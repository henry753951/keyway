import assert from "node:assert/strict";
import test from "node:test";
import {
  prometheusClient,
  PrometheusUnavailable,
  parseMatrix,
  parseVector,
  type Prometheus,
  type Series,
} from "../src/features/service-status/prometheus.ts";
import { readMemberStatus } from "../src/features/service-status/viewer.ts";
import { probeTargets } from "../src/features/service-status/targets.ts";
import { buildIncidentLog, readIncidents } from "../src/features/service-status/incidents.ts";
import {
  HISTORY_SLOTS,
  queries,
  readDetail,
  readOverview,
  RANGE_KEYS,
  rangeSlots,
  stateOf,
} from "../src/features/service-status/monitoring.ts";

const end = 1_800_000_000;
const targets = [
  { id: "docs", name: "Private details", memberName: "文件" },
  { id: "other", name: "Admin only" },
  { id: "web", name: "Web", memberName: "網站" },
];
const point = (time: number, value: number | null) => ({ time, value });
const sample = (value: number | null, id = "docs") => ({ labels: { id }, value });
const series = (points: Series["points"], id = "docs") => ({ labels: { id }, points });
const empty: Prometheus = { query: async () => [], queryRange: async () => [] };

test("member status contains only explicitly public names and states, never labels or admin data", async () => {
  let calls = 0;
  const client: Prometheus = {
    async query(query, time) {
      calls++;
      assert.equal(query, queries.up);
      assert.match(query, /timestamp\(probe_success.*time\(\) - 120/);
      assert.equal(time, end);
      return [sample(0), sample(1, "other"), sample(1, "removed")];
    },
    async queryRange() {
      throw Error("members do not read history");
    },
  };
  assert.deepEqual(await readMemberStatus(client, targets, end + 38), [
    { name: "文件", state: "down" },
    { name: "網站", state: "unknown" },
  ]);
  assert.deepEqual(await readMemberStatus(client, [targets[1]!], end), []);
  assert.equal(calls, 1);
  for (const memberName of [
    "https://private.example",
    "private.example",
    "192.0.2.1",
    "user@example.test",
    "::1",
    "bad\nlabel",
  ])
    assert.equal(probeTargets.safeParse([{ ...targets[0], memberName }]).success, false);
  assert.equal(probeTargets.safeParse([...targets, targets[0]]).success, false);
  assert.equal(probeTargets.safeParse([{ ...targets[0], id: 'x"} or vector(1)' }]).success, false);
});

test("missing and ambiguous metrics remain unknown and historical gaps remain empty", async () => {
  for (const value of [null, undefined, NaN, Infinity, -1, 0.5, 2])
    assert.equal(stateOf(value), "unknown");
  const client: Prometheus = {
    async query(query) {
      if (query === queries.up) return [sample(1), sample(0, "web"), sample(1, "web")];
      if (query === queries.latency) return [sample(0.041)];
      if (query === queries.uptimeDay) return [sample(0.98765)];
      if (query === queries.certExpiry) return [sample(1e50)];
      return [];
    },
    async queryRange(query, start, until, step) {
      assert.equal(until, end);
      if (query !== queries.history) return [];
      assert.equal(start, end - (HISTORY_SLOTS - 1) * step);
      return [series([point(start, 0), point(end - step, null), point(end, 1)])];
    },
  };
  const overview = await readOverview(client, targets, end);
  assert.deepEqual(
    overview.services.map((s) => s.state),
    ["up", "unknown", "unknown"],
  );
  const docs = overview.services[0]!;
  assert.equal(docs.latencyMs, 41);
  assert.equal(docs.certExpiresAt, null);
  assert.deepEqual(docs.uptime, { day: 0.9877, week: null, month: null });
  assert.equal(docs.history.length, HISTORY_SLOTS);
  assert.equal(docs.history[0], 0);
  assert.deepEqual(docs.history.slice(-3), [null, null, 1]);
  assert.ok(docs.latencyTrend.every((v) => v === null));
});

test("fixed detail periods select the requested id only and preserve phase timing", async () => {
  const summary = (await readOverview(empty, targets, end)).services[0]!;
  for (const range of RANGE_KEYS) {
    const client: Prometheus = {
      async query(query) {
        assert.match(query, /id="docs"/);
        return [{ labels: { phase: "tls" }, value: 0.045 }];
      },
      async queryRange(query, start, until, step) {
        assert.match(query, /id="docs"/);
        assert.equal((until - start) / step + 1, rangeSlots(range));
        return [series([point(until, 0.1)], "other"), series([point(until, 0.25)])];
      },
    };
    const detail = await readDetail(
      client,
      summary,
      range,
      () => readIncidents(empty, targets, end),
      end,
    );
    assert.equal(detail.availability.length, rangeSlots(range));
    assert.equal(detail.latency.p95.at(-1), 250);
    assert.equal(detail.total.p50.at(-1), 250);
    assert.equal(detail.availability.at(-1), 0.25);
    assert.equal(detail.phasesMs.tls, 45);
    assert.equal(detail.phasesMs.resolve, null);
  }
});

test("only consecutive failed checks form an incident, and gaps split outages", () => {
  const log = buildIncidentLog(
    targets,
    [
      series([point(end - 1200, 0), point(end - 900, 0), point(end - 600, null), point(end, 0)]),
      series([point(end, 0)], "removed"),
    ],
    end,
  );
  assert.deepEqual(
    log.incidents.map((i) => [i.serviceId, i.seconds, i.end]),
    [
      ["docs", 300, null],
      ["docs", 600, new Date((end - 900) * 1000).toISOString()],
    ],
  );
});

test("Prometheus responses validate type, numbers and timestamps before use", () => {
  const result = (resultType: string, row: unknown) => ({
    status: "success",
    data: { resultType, result: [row] },
  });
  const metric = { id: "docs" };
  for (const value of ["NaN", "+Inf", "-Inf", "", " ", "0x1"])
    assert.deepEqual(parseVector(result("vector", { metric, value: [end, value] })), [
      sample(null),
    ]);
  assert.deepEqual(parseMatrix(result("matrix", { metric, values: [[end, "3.5e-2"]] })), [
    series([point(end, 0.035)]),
  ]);
  assert.throws(
    () => parseVector(result("matrix", { metric, value: [end, "0"] })),
    PrometheusUnavailable,
  );
  assert.throws(
    () => parseMatrix(result("matrix", { metric, values: [[1e30, "1"]] })),
    PrometheusUnavailable,
  );
});

test("bounded Prometheus requests preserve configured subpaths, reject redirects and suppress upstream errors", async () => {
  const base = "https://metrics.example.test/prom";
  const client = prometheusClient(base, {
    fetcher: async (input, init) => {
      assert.equal(String(input), base + "/api/v1/query");
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal instanceof AbortSignal);
      assert.equal(new URLSearchParams(String(init?.body)).get("query"), queries.up);
      return Response.json({ status: "success", data: { resultType: "vector", result: [] } });
    },
  });
  assert.deepEqual(await client.query(queries.up, end), []);
  for (const url of [
    "file:///tmp/data",
    "http://user:pass@example.test",
    "https://example.test/?q=x",
  ])
    assert.throws(() => prometheusClient(url), PrometheusUnavailable);
  for (const response of [
    new Response("test-only upstream details", { status: 500 }),
    new Response("bad json"),
    new Response("123456789"),
  ]) {
    const broken = prometheusClient(base, { maxBytes: 8, fetcher: async () => response });
    await assert.rejects(broken.query(queries.up, end), { message: "prometheus_unavailable" });
  }
  let stopped = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("測試資料"));
    },
    cancel() {
      stopped = true;
    },
  });
  const capped = prometheusClient(base, { maxBytes: 8, fetcher: async () => new Response(stream) });
  await assert.rejects(capped.query(queries.up, end), PrometheusUnavailable);
  assert.equal(stopped, true);
});
