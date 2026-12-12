import type { Incident, IncidentLog } from "./incidents.ts";
import type { Prometheus, Sample, Series } from "./prometheus.ts";
import { promString } from "./prometheus.ts";
import { byLabel, iso, limited, minute, ms, ratio, slotValues } from "./series.ts";
import { PROBE_JOB, probeId, probeTargets, type ProbeTarget } from "./targets.ts";

/**
 * Service status from Prometheus: PromQL for the probe job, and pure functions that turn
 * the answers into the service list and one service's detail.
 */

/** 30 days in 90 slots for the history strip. */
export const HISTORY_SLOTS = 90;
export const HISTORY_STEP_SECONDS = (30 * 86_400) / HISTORY_SLOTS;
/** The list's response-time sparkline: 24 hours in 48 half-hour slots. */
export const TREND_SLOTS = 48;
export const TREND_STEP_SECONDS = 30 * 60;

/**
 * The detail page's periods. Each slot is one point of both charts; steps keep every
 * period under 100 points (24 h: 15 min, 7 d: 2 h, 30 d: 8 h, the history strip's slot).
 */
export const RANGES = {
  "24h": { seconds: 86_400, step: 15 * 60 },
  "7d": { seconds: 7 * 86_400, step: 2 * 3600 },
  "30d": { seconds: 30 * 86_400, step: HISTORY_STEP_SECONDS },
} as const;
export type Range = keyof typeof RANGES;
export const RANGE_KEYS = ["24h", "7d", "30d"] as const satisfies readonly Range[];
export const rangeSlots = (range: Range) => RANGES[range].seconds / RANGES[range].step;

const probe = `job=${promString(PROBE_JOB)}`;

/**
 * The server's own response time: blackbox's processing + transfer phases. A probe's total
 * also resolves DNS and opens a new TCP and TLS connection every time, which browsers cache and reuse, so the total overstates what people feel.
 */
const serverTime = (selector: string) =>
  `sum without (phase) (probe_http_duration_seconds{${selector},phase=~"processing|transfer"})`;

/** Blackbox's request phases, in the order a request goes through them. */
export const PHASES = ["resolve", "connect", "tls", "processing", "transfer"] as const;
export type Phase = (typeof PHASES)[number];

export const queries = {
  // A stale series may still fall inside the Prometheus lookback window.
  up: `min by (id) (probe_success{${probe}} and (timestamp(probe_success{${probe}}) >= time() - 120))`,
  uptimeDay: `avg by (id) (avg_over_time(probe_success{${probe}}[24h]))`,
  uptimeWeek: `avg by (id) (avg_over_time(probe_success{${probe}}[7d]))`,
  uptimeMonth: `avg by (id) (avg_over_time(probe_success{${probe}}[30d]))`,
  latency: `max by (id) (${serverTime(probe)})`,
  latencyP95: `max by (id) (quantile_over_time(0.95, (${serverTime(probe)})[24h:1m]))`,
  total: `max by (id) (probe_duration_seconds{${probe}})`,
  certExpiry: `min by (id) (probe_ssl_earliest_cert_expiry{${probe}})`,
  history: `avg by (id) (avg_over_time(probe_success{${probe}}[${HISTORY_STEP_SECONDS}s]))`,
  trend: `avg by (id) (avg_over_time((${serverTime(probe)})[${TREND_STEP_SECONDS}s:1m]))`,
};

/**
 * One service over a period: median and p95 of the server response time and of the probe's
 * total per slot, availability per slot, and each phase's average over the whole period.
 */
const serviceQuery = (id: string, range: Range) => {
  probeId.parse(id);
  const { step, seconds } = RANGES[range];
  const selector = `${probe},id=${promString(id)}`;
  const server = `(${serverTime(selector)})[${step}s:1m]`;
  return {
    p50: `max by (id) (quantile_over_time(0.5, ${server}))`,
    p95: `max by (id) (quantile_over_time(0.95, ${server}))`,
    totalP50: `max by (id) (quantile_over_time(0.5, probe_duration_seconds{${selector}}[${step}s]))`,
    totalP95: `max by (id) (quantile_over_time(0.95, probe_duration_seconds{${selector}}[${step}s]))`,
    availability: `avg by (id) (avg_over_time(probe_success{${selector}}[${step}s]))`,
    phases: `max by (phase) (avg_over_time(probe_http_duration_seconds{${selector}}[${seconds}s]))`,
  };
};

export type State = "up" | "down" | "unknown";
export type Uptime = { day: number | null; week: number | null; month: number | null };
export type ServiceSummary = ProbeTarget & {
  state: State;
  uptime: Uptime;
  /** Server response time (processing + transfer), latest and 24-hour p95. */
  latencyMs: number | null;
  latencyP95Ms: number | null;
  /** The probe's whole time, including DNS and a new TCP/TLS connection. */
  totalMs: number | null;
  certExpiresAt: string | null;
  /** Share of successful probes per slot, oldest first; null where nothing was probed. */
  history: (number | null)[];
  /** Average server response time (ms) per half hour over 24 hours, oldest first. */
  latencyTrend: (number | null)[];
};
export type Overview = {
  checkedAt: string;
  historyEnd: string;
  historyStepSeconds: number;
  trendStepSeconds: number;
  services: ServiceSummary[];
};
export type ServiceDetail = ServiceSummary & {
  checkedAt: string;
  range: Range;
  /** Slot length; the last slot ends at checkedAt. */
  stepSeconds: number;
  /** Server response time per slot. */
  latency: { p50: (number | null)[]; p95: (number | null)[] };
  /** The probe's total time per slot. */
  total: { p50: (number | null)[]; p95: (number | null)[] };
  /** Each request phase's average over the period (ms). */
  phasesMs: Record<Phase, number | null>;
  availability: (number | null)[];
  /** This service's incidents in the last 30 days, newest first. */
  incidents: Incident[];
  incidentStepSeconds: number;
  /** When the current state began, if an incident in the last 30 days says so. */
  lastChangeAt: string | null;
};

export function stateOf(value: number | null | undefined): State {
  if (value === 1) return "up";
  return value === 0 ? "down" : "unknown";
}

/** Availability ratios placed into slots (clamped to 0–1). */
export const slots = (series: Series | undefined, end: number, step: number, count: number) =>
  slotValues(series, end, step, count, (value) => ratio(value));

type OverviewAnswers = Record<Exclude<keyof typeof queries, "history" | "trend">, Sample[]> & {
  history: Series[];
  trend: Series[];
};

export function buildOverview(
  targets: readonly ProbeTarget[],
  answers: OverviewAnswers,
  now: number,
): Overview {
  const up = byLabel(answers.up, "id");
  const day = byLabel(answers.uptimeDay, "id");
  const week = byLabel(answers.uptimeWeek, "id");
  const month = byLabel(answers.uptimeMonth, "id");
  const latency = byLabel(answers.latency, "id");
  const p95 = byLabel(answers.latencyP95, "id");
  const total = byLabel(answers.total, "id");
  const cert = byLabel(answers.certExpiry, "id");
  const history = new Map(answers.history.map((series) => [series.labels.id, series]));
  const trend = new Map(answers.trend.map((series) => [series.labels.id, series]));
  return {
    checkedAt: iso(now),
    historyEnd: iso(now),
    historyStepSeconds: HISTORY_STEP_SECONDS,
    trendStepSeconds: TREND_STEP_SECONDS,
    services: targets.map((target) => {
      const expiry = cert.get(target.id) ?? null;
      return {
        ...target,
        state: stateOf(up.get(target.id)),
        uptime: {
          day: ratio(day.get(target.id) ?? null),
          week: ratio(week.get(target.id) ?? null),
          month: ratio(month.get(target.id) ?? null),
        },
        latencyMs: ms(latency.get(target.id) ?? null),
        latencyP95Ms: ms(p95.get(target.id) ?? null),
        totalMs: ms(total.get(target.id) ?? null),
        // Plain-HTTP targets and failed handshakes have no certificate sample.
        certExpiresAt:
          expiry && expiry > 0 && expiry <= 253402300799 ? iso(Math.round(expiry)) : null,
        history: slots(history.get(target.id), now, HISTORY_STEP_SECONDS, HISTORY_SLOTS),
        latencyTrend: slotValues(trend.get(target.id), now, TREND_STEP_SECONDS, TREND_SLOTS, ms),
      };
    }),
  };
}

/** Administrator read. Fail the whole overview when a query failed. */
export async function readOverview(
  prometheus: Prometheus,
  targets: readonly ProbeTarget[],
  now = Math.floor(Date.now() / 1000),
): Promise<Overview> {
  const verified = probeTargets.parse(targets);
  const time = minute(now);
  const instant = (promql: string) => prometheus.query(promql, time);
  const range = (promql: string, step: number, count: number) =>
    prometheus.queryRange(promql, time - (count - 1) * step, time, step);
  const [
    up,
    uptimeDay,
    uptimeWeek,
    uptimeMonth,
    latency,
    latencyP95,
    total,
    certExpiry,
    history,
    trend,
  ] = await limited(
    [
      () => instant(queries.up),
      () => instant(queries.uptimeDay),
      () => instant(queries.uptimeWeek),
      () => instant(queries.uptimeMonth),
      () => instant(queries.latency),
      () => instant(queries.latencyP95),
      () => instant(queries.total),
      () => instant(queries.certExpiry),
      () => range(queries.history, HISTORY_STEP_SECONDS, HISTORY_SLOTS),
      () => range(queries.trend, TREND_STEP_SECONDS, TREND_SLOTS),
    ],
    4,
  );
  return buildOverview(
    verified,
    {
      up,
      uptimeDay,
      uptimeWeek,
      uptimeMonth,
      latency,
      latencyP95,
      total,
      certExpiry,
      history,
      trend,
    },
    time,
  );
}

/** When the current state began: the ongoing incident's start, or the last one's end. */
export function lastChange(state: State, incidents: readonly Incident[]): string | null {
  const latest = incidents[0];
  if (!latest || state === "unknown") return null;
  if (state === "down") return latest.end === null ? latest.start : null;
  return latest.end;
}

export function buildDetail(
  summary: ServiceSummary,
  range: Range,
  answers: {
    p50: Series[];
    p95: Series[];
    totalP50: Series[];
    totalP95: Series[];
    availability: Series[];
    phases: Sample[];
  },
  log: Pick<IncidentLog, "incidents" | "stepSeconds">,
  end: number,
): ServiceDetail {
  const { step } = RANGES[range];
  const count = rangeSlots(range);
  const phases = byLabel(answers.phases, "phase");
  const incidents = log.incidents
    .filter((incident) => incident.serviceId === summary.id)
    .slice(0, 100)
    .map(({ start, end: until, seconds }) => ({ start, end: until, seconds }));
  return {
    ...summary,
    checkedAt: iso(end),
    range,
    stepSeconds: step,
    latency: {
      p50: slotValues(
        answers.p50.find((s) => s.labels.id === summary.id),
        end,
        step,
        count,
        ms,
      ),
      p95: slotValues(
        answers.p95.find((s) => s.labels.id === summary.id),
        end,
        step,
        count,
        ms,
      ),
    },
    total: {
      p50: slotValues(
        answers.totalP50.find((s) => s.labels.id === summary.id),
        end,
        step,
        count,
        ms,
      ),
      p95: slotValues(
        answers.totalP95.find((s) => s.labels.id === summary.id),
        end,
        step,
        count,
        ms,
      ),
    },
    phasesMs: Object.fromEntries(
      PHASES.map((phase) => [phase, ms(phases.get(phase) ?? null)]),
    ) as Record<Phase, number | null>,
    availability: slots(
      answers.availability.find((s) => s.labels.id === summary.id),
      end,
      step,
      count,
    ),
    incidents,
    incidentStepSeconds: log.stepSeconds,
    lastChangeAt: lastChange(summary.state, incidents),
  };
}

export async function readDetail(
  prometheus: Prometheus,
  summary: ServiceSummary,
  range: Range,
  incidents: () => Promise<IncidentLog>,
  now = Math.floor(Date.now() / 1000),
): Promise<ServiceDetail> {
  const end = minute(now);
  const { step } = RANGES[range];
  const start = end - (rangeSlots(range) - 1) * step;
  const service = serviceQuery(summary.id, range);
  const [p50, p95, totalP50, totalP95, availability, phases, log] = await limited(
    [
      () => prometheus.queryRange(service.p50, start, end, step),
      () => prometheus.queryRange(service.p95, start, end, step),
      () => prometheus.queryRange(service.totalP50, start, end, step),
      () => prometheus.queryRange(service.totalP95, start, end, step),
      () => prometheus.queryRange(service.availability, start, end, step),
      () => prometheus.query(service.phases, end),
      () => incidents(),
    ],
    4,
  );
  return buildDetail(
    summary,
    range,
    { p50, p95, totalP50, totalP95, availability, phases },
    log,
    end,
  );
}
