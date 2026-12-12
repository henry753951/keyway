import type { AgentApi } from "./agent-api.ts";
import { parseCidrList, targetProblem } from "./gateway-config.ts";
import { refusedOutcome, runProbe, type ProbeJob, type ProbeOutcome } from "./probe-check.ts";

/** Probes run at once by one agent; more in the same moment are skipped (the API times them out). */
export const PROBE_CONCURRENCY = 8;

/**
 * Runs a probe unless this agent's own hard blocks (interface addresses, operator blocks,
 * discovered ingress pods) refuse its target; the API checked the approved networks already.
 */
export async function probeLocally(
  job: ProbeJob,
  blocked: string,
  run: (job: ProbeJob) => Promise<ProbeOutcome> = runProbe,
): Promise<ProbeOutcome> {
  try {
    if (targetProblem(job.host, [], parseCidrList(blocked), true)) return refusedOutcome(job);
  } catch {
    return refusedOutcome(job);
  }
  return run(job);
}

/**
 * Starts probes handed over on the stream, at most PROBE_CONCURRENCY at once. `blocked` is the
 * agent's own hard blocks, or null while the ingress pods' addresses are unproven.
 */
export function probeRunner(deps: {
  api: AgentApi;
  agentId: string;
  blocked: () => string | null;
}) {
  const { api } = deps;
  let probesRunning = 0;
  /** Runs one queued probe in the background and posts its fixed-code result. */
  return function startProbe(job: ProbeJob) {
    if (probesRunning >= PROBE_CONCURRENCY) return;
    probesRunning += 1;
    // Without proof of the ingress pods' own addresses, nothing is probed.
    const blocked = deps.blocked();
    void (blocked === null ? Promise.resolve(refusedOutcome(job)) : probeLocally(job, blocked))
      .then((outcome) =>
        fetch(`${api.base}/api/v1/gateway-agent/probe-results`, {
          method: "POST",
          headers: { ...api.headers, "content-type": "application/json" },
          body: JSON.stringify({ agentId: deps.agentId, probeId: job.id, ...outcome }),
          signal: AbortSignal.any([api.signal, AbortSignal.timeout(10_000)]),
        }),
      )
      .catch(() => {
        /* A lost result reads as missing; the API's deadline finishes the probe. */
      })
      .finally(() => {
        probesRunning -= 1;
      });
  };
}
