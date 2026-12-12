import type { Sample, Series } from "./prometheus.ts";

/** Small shared pieces for turning Prometheus answers into the status page's numbers. */

export const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** Clamped to 0–1 and rounded to four places (0.01%). */
export const ratio = (value: number | null) =>
  value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

export const ms = (seconds: number | null) =>
  seconds === null || seconds < 0 || !Number.isFinite(seconds * 1000)
    ? null
    : Math.round(seconds * 1000);

/** Evaluation time for a read: the current minute, so cached answers line up. */
export const minute = (seconds: number) => seconds - (seconds % 60);

export function byLabel(samples: readonly Sample[], label: string): Map<string, number | null> {
  const values = new Map<string, number | null>();
  for (const sample of samples) {
    const key = sample.labels[label];
    if (key !== undefined) values.set(key, values.has(key) ? null : sample.value);
  }
  return values;
}

/**
 * Range points placed into `count` slots ending at `end` (the last slot is the point at
 * `end`); missing slots stay null. `map` converts each value (e.g. seconds to ms).
 */
export function slotValues(
  series: Series | undefined,
  end: number,
  step: number,
  count: number,
  map: (value: number) => number | null = (value) => value,
): (number | null)[] {
  const result: (number | null)[] = Array.from({ length: count }, () => null);
  const start = end - (count - 1) * step;
  for (const point of series?.points ?? []) {
    const index = Math.round((point.time - start) / step);
    if (index >= 0 && index < count && point.value !== null) result[index] = map(point.value);
  }
  return result;
}

/** Runs the loaders with at most `limit` in flight; answers keep the loaders' order. */
export async function limited<const L extends readonly (() => Promise<unknown>)[]>(
  loaders: L,
  limit: number,
): Promise<{ -readonly [K in keyof L]: Awaited<ReturnType<L[K]>> }> {
  const results: unknown[] = [];
  let next = 0;
  async function worker() {
    while (next < loaders.length) {
      const index = next++;
      results[index] = await loaders[index]!();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, loaders.length) }, worker));
  // Each slot was filled by its own loader above.
  return results as { -readonly [K in keyof L]: Awaited<ReturnType<L[K]>> };
}
