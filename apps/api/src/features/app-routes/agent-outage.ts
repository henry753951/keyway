/**
 * API restarts (rolling releases) briefly drop the connection. A failure to reach the API is
 * reported only once it has lasted this long; the held state keeps serving meanwhile, and a
 * state that actually ages out is reported as `access_state_stale` regardless.
 */
export const API_OUTAGE_GRACE_MS = 90_000;

/** Errors that only mean the API could not be reached; signature or policy refusals never match. */
export const isOutage = (error: string | null) =>
  error === "api: access state unavailable" ||
  error === "api: unreachable (keeping the applied configuration)" ||
  /^api: (access state )?HTTP \d+$/.test(error ?? "");

/** Remembers when an outage began so a brief one never reaches the heartbeat. */
export function outageTracker(graceMs = API_OUTAGE_GRACE_MS) {
  let since: number | null = null;
  return {
    fail(now = Date.now()) {
      since ??= now;
    },
    ok() {
      since = null;
    },
    lasting(now = Date.now()) {
      return since !== null && now - since >= graceMs;
    },
  };
}
