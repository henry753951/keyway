import type { AgentApi } from "./agent-api.ts";
import type { SignedAccess } from "./agent-access-state.ts";
import type { Signed } from "./agent-config.ts";
import type { AgentSettings } from "./agent-settings.ts";
import { streamQuery, streamReplySchema } from "./agent-stream-protocol.ts";
import { ACCESS_STATE_MAX_AGE_MS, type AccessIndex } from "./gateway-access.ts";
import type { ProbeJob } from "./probe-check.ts";

/** Age at which the agent asks the API for a newly signed access state. */
const ACCESS_RENEW_AGE_MS = ACCESS_STATE_MAX_AGE_MS / 2;
/** Least time between two such requests once one has succeeded. */
const ACCESS_RENEW_GAP_MS = 30_000;

/**
 * Follows the API's state stream until the agent stops: configuration, access state (full or
 * as deltas) and probes as they happen. The follower keeps what only the stream needs (renewal,
 * probe cursor, whether to ask for a full snapshot); everything applied belongs to the agent.
 */
export function followStream(deps: {
  settings: Pick<AgentSettings, "GATEWAY_AGENT_ID" | "KEYWAY_VERSION">;
  api: AgentApi;
  wait: (ms: number) => Promise<void>;
  stopped: () => boolean;
  /** The newest configuration version Traefik routes. */
  routedVersion: () => number | null;
  /** The newest configuration received, applied or refused. */
  receivedVersion: () => number | null;
  access: () => AccessIndex | null;
  /** The delta log grew long or the snapshot is old: ask for everything. */
  snapshotDue: () => boolean;
  applyConfig: (signed: Signed) => Promise<void>;
  applyAccess: (signed: SignedAccess) => Promise<boolean>;
  applyAccessDelta: (signed: SignedAccess) => Promise<boolean>;
  startProbe: (job: ProbeJob) => void;
  accessError: (error: string) => void;
  apiFailed: (accessMessage: string, configMessage: string) => void;
  apiAnswered: () => void;
}): Promise<void> {
  const { settings, api, wait } = deps;
  // When a signed state was last accepted from the API (local clock); never for a disk copy.
  let renewedAt = 0;
  // The newest probe this agent has been handed; probes arrive on the same long poll.
  let probeCursor = 0;
  /**
   * An empty reply means "unchanged" and never resets the state's age. Only a newly signed state
   * does, so one is requested (no `access` in the query, even at the same generation) once the
   * held copy is halfway to stale. The gap bounds requests if the API's clock lags.
   */
  const renewDue = () => {
    const now = Date.now();
    const access = deps.access();
    return (
      !access ||
      (now - access.issuedAt >= ACCESS_RENEW_AGE_MS && now - renewedAt >= ACCESS_RENEW_GAP_MS)
    );
  };
  async function acceptAccessReply(
    signed: SignedAccess & { digest?: string | undefined; delta?: true | undefined },
  ) {
    if (signed.delta) {
      // A delta that does not fit what is held: the next round asks for a full snapshot.
      if (!(await deps.applyAccessDelta(signed))) {
        needFull = true;
        return;
      }
      renewedAt = Date.now();
      return;
    }
    if (!(await deps.applyAccess(signed))) return wait(2000);
    needFull = false;
    renewedAt = Date.now();
    // The API resends a generation whose digest differs from the agent's; if the two ever
    // computed digests differently, this keeps that from becoming a tight loop.
    if (signed.digest !== undefined && signed.digest !== deps.access()?.digest) {
      deps.accessError("access_digest_mismatch");
      await wait(2000);
    }
  }
  /** Set when a delta did not fit, or the delta log grew long: ask for a full snapshot. */
  let needFull = false;
  const fullDue = () => needFull || deps.snapshotDue();

  /** One round of the state stream: waits until the API has something new (up to 25 s). */
  async function streamRound(): Promise<void> {
    const renew = renewDue();
    const full = fullDue();
    const access = deps.access();
    const reply = await fetch(
      `${api.base}/api/v1/gateway-agent/stream?${streamQuery({
        agentId: settings.GATEWAY_AGENT_ID,
        applied: deps.routedVersion(),
        seen: deps.receivedVersion(),
        // Renewal is an (often empty) delta; only a log that grew long asks for everything.
        access: access && !full ? { generation: access.generation, digest: access.digest } : null,
        probe: probeCursor,
        renew,
        ...(settings.KEYWAY_VERSION && { version: settings.KEYWAY_VERSION }),
      })}`,
      { headers: api.headers, signal: AbortSignal.any([api.signal, AbortSignal.timeout(40_000)]) },
    );
    if (reply.status === 204) {
      deps.apiAnswered();
      // Nothing to renew with: ask for the whole state next.
      if (renew) {
        needFull = true;
        await wait(2000);
      }
      return;
    }
    if (reply.status !== 200) {
      deps.apiFailed(`api: access state HTTP ${reply.status}`, `api: HTTP ${reply.status}`);
      await wait(2000);
      return;
    }
    deps.apiAnswered();
    const parsed = streamReplySchema.safeParse(await reply.json().catch(() => null));
    if (!parsed.success) {
      deps.accessError("api: stream reply invalid");
      await wait(2000);
      return;
    }
    const { config, access: signedAccess, probes } = parsed.data;
    if (probes) {
      probeCursor = Math.max(probeCursor, probes.cursor);
      for (const job of probes.probes) deps.startProbe(job);
    }
    if (config) await deps.applyConfig(config);
    if (signedAccess) await acceptAccessReply(signedAccess);
    else if (renew) await wait(2000);
  }

  /** Follows the API: every change to configuration, access state or probes as it happens. */
  async function follow() {
    while (!deps.stopped()) {
      try {
        await streamRound();
      } catch {
        if (deps.stopped()) break;
        deps.apiFailed(
          "api: access state unavailable",
          "api: unreachable (keeping the applied configuration)",
        );
        await wait(2000);
      }
    }
  }
  return follow();
}
