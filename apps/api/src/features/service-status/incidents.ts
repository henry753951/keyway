import type { Prometheus, Series } from "./prometheus.ts";
import { promString } from "./prometheus.ts";
import { iso, minute } from "./series.ts";
import { PROBE_JOB, type ProbeTarget } from "./targets.ts";

/**
 * Outages over the last 30 days, from probe_success at a 5-minute resolution.
 *
 * Each evaluation point is the worst probe in the 5 minutes before it, and the query keeps
 * only failing points, so a month with no outages costs almost nothing to read. A run of
 * consecutive failing points is one incident: it starts one step before its first point
 * (the failure happened within that window) and ends at its last point. Times are therefore
 * accurate to about 5 minutes, and one failed probe shows as a 5-minute incident. A gap in
 * the data (probe not running) is not counted as an outage. Runs that reach the latest
 * evaluation are ongoing.
 */

export const INCIDENT_STEP_SECONDS = 5 * 60;
export const INCIDENT_WINDOW_SECONDS = 30 * 86_400;
/** At most this many incidents in one answer, newest first. */
export const INCIDENT_LIMIT = 300;

export const incidentQuery = `min by (id) (min_over_time(probe_success{job=${promString(PROBE_JOB)}}[${INCIDENT_STEP_SECONDS}s])) < 1`;

export type Incident = { start: string; end: string | null; seconds: number };
export type ServiceIncident = Incident & { serviceId: string; serviceName: string };
export type IncidentLog = {
  checkedAt: string;
  since: string;
  stepSeconds: number;
  incidents: ServiceIncident[];
  /** More than INCIDENT_LIMIT incidents: the oldest were left out. */
  truncated: boolean;
};

/** Consecutive failing points as incidents, newest first. `end` is the last evaluation. */
export function failureRuns(series: Series | undefined, step: number, end: number): Incident[] {
  const runs: Incident[] = [];
  let first: number | null = null;
  let last = 0;
  const close = (ongoing: boolean) => {
    if (first === null) return;
    const start = first - step;
    runs.push({
      start: iso(start),
      end: ongoing ? null : iso(last),
      seconds: (ongoing ? end : last) - start,
    });
    first = null;
  };
  for (const point of series?.points ?? []) {
    if (point.value !== 0 || point.time > end) continue;
    if (first !== null && point.time - last > step * 1.5) close(false);
    first ??= point.time;
    last = point.time;
  }
  close(first !== null && last >= end - step / 2);
  return runs.reverse();
}

/** Every current target's incidents, newest first; ids no longer probed are left out. */
export function buildIncidentLog(
  targets: readonly Pick<ProbeTarget, "id" | "name">[],
  series: readonly Series[],
  end: number,
  step = INCIDENT_STEP_SECONDS,
): IncidentLog {
  const names = new Map(targets.map((target) => [target.id, target.name]));
  const all: ServiceIncident[] = [];
  for (const entry of series) {
    const id = entry.labels.id;
    const name = id === undefined ? undefined : names.get(id);
    if (id === undefined || name === undefined) continue;
    for (const run of failureRuns(entry, step, end))
      all.push({ ...run, serviceId: id, serviceName: name });
  }
  all.sort((a, b) => b.start.localeCompare(a.start) || a.serviceName.localeCompare(b.serviceName));
  return {
    checkedAt: iso(end),
    since: iso(end - INCIDENT_WINDOW_SECONDS),
    stepSeconds: step,
    incidents: all.slice(0, INCIDENT_LIMIT),
    truncated: all.length > INCIDENT_LIMIT,
  };
}

export async function readIncidents(
  prometheus: Prometheus,
  targets: readonly ProbeTarget[],
  now = Math.floor(Date.now() / 1000),
): Promise<IncidentLog> {
  const end = minute(now);
  const series = await prometheus.queryRange(
    incidentQuery,
    end - INCIDENT_WINDOW_SECONDS + INCIDENT_STEP_SECONDS,
    end,
    INCIDENT_STEP_SECONDS,
  );
  return buildIncidentLog(targets, series, end);
}
