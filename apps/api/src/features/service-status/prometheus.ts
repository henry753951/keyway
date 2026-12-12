import { z } from "zod";

/**
 * A minimal Prometheus HTTP API reader: instant and range queries with a short timeout,
 * responses validated before use. Upstream error text never leaves this module.
 */

const sampleValue = z.tuple([z.number().min(0).max(253402300799), z.string().max(80)]);
const labels = z.record(z.string(), z.string());

const vectorResponse = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("vector"),
    result: z.array(z.object({ metric: labels, value: sampleValue })).max(5000),
  }),
});
const matrixResponse = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("matrix"),
    result: z
      .array(z.object({ metric: labels, values: z.array(sampleValue).max(11_000) }))
      .max(1000),
  }),
});

export type Sample = { labels: Record<string, string>; value: number | null };
export type Series = {
  labels: Record<string, string>;
  /** Unix seconds and value; non-finite values (NaN, ±Inf) become null. */
  points: { time: number; value: number | null }[];
};

export class PrometheusUnavailable extends Error {
  constructor() {
    super("prometheus_unavailable");
  }
}

const numeric = (raw: string): number | null => {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

export function parseVector(body: unknown): Sample[] {
  const parsed = vectorResponse.safeParse(body);
  if (!parsed.success) throw new PrometheusUnavailable();
  return parsed.data.data.result.map((row) => ({
    labels: row.metric,
    value: numeric(row.value[1]),
  }));
}

export function parseMatrix(body: unknown): Series[] {
  const parsed = matrixResponse.safeParse(body);
  if (!parsed.success) throw new PrometheusUnavailable();
  return parsed.data.data.result.map((row) => ({
    labels: row.metric,
    points: row.values.map(([time, raw]) => ({ time, value: numeric(raw) })),
  }));
}

/** A PromQL string literal for a label value (ids are validated first; this is defence). */
export const promString = (value: string) => JSON.stringify(value);

export type Prometheus = {
  query(promql: string, time: number): Promise<Sample[]>;
  queryRange(promql: string, start: number, end: number, step: number): Promise<Series[]>;
};

/** Count decoded bytes while streaming, including when Content-Length is absent. */
async function readBody(response: Response, maxBytes: number) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new PrometheusUnavailable();
  }
  const reader = response.body.getReader();
  let count = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      count += part.value.byteLength;
      if (count > maxBytes) throw new PrometheusUnavailable();
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    await reader.cancel();
    throw new PrometheusUnavailable();
  } finally {
    reader.releaseLock();
  }
}

export function prometheusClient(
  baseUrl: string,
  {
    timeoutMs = 4000,
    maxBytes = 8_000_000,
    fetcher = fetch,
  }: { timeoutMs?: number; maxBytes?: number; fetcher?: typeof fetch } = {},
): Prometheus {
  if (!URL.canParse(baseUrl)) throw new PrometheusUnavailable();
  const base = new URL(baseUrl);
  if (
    !["https:", "http:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw new PrometheusUnavailable();
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  async function call(path: string, params: Record<string, string>): Promise<unknown> {
    try {
      const response = await fetcher(new URL(path, base), {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(params),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return await readBody(response, maxBytes);
    } catch {
      throw new PrometheusUnavailable();
    }
  }
  return {
    async query(promql, time) {
      return parseVector(await call("api/v1/query", { query: promql, time: String(time) }));
    },
    async queryRange(promql, start, end, step) {
      return parseMatrix(
        await call("api/v1/query_range", {
          query: promql,
          start: String(start),
          end: String(end),
          step: String(step),
        }),
      );
    },
  };
}
