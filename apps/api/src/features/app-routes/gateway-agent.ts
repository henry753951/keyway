import { appendFile, readFile, rm } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { join } from "node:path";
import { AccessIndex, TokenLimiter } from "./gateway-access.ts";
import { applyDelta, changesIdentities } from "./access-delta.ts";
import { ReservedLimiter, type Tombstones } from "./reserved-paths.ts";
import { PolicyTable } from "./access-policy.ts";
import type { IdentitySigner } from "./gateway-identity.ts";
import {
  renderTraefik,
  routeRoutingHash,
  routingProjection,
  type RenderOptions,
  type RoutingProjection,
} from "./gateway-routing.ts";
import { TraefikWriter } from "./traefik-writer.ts";
import { parseCidrList, type GatewayConfig } from "./gateway-config.ts";
import { agentApi } from "./agent-api.ts";
import {
  acceptAccess,
  acceptDelta,
  identitySigner,
  keepLocalSessions,
  settleLocalSessions,
  type LocalSession,
  type SignedAccess,
} from "./agent-access-state.ts";
import { authServer } from "./agent-auth-server.ts";
import { acceptConfig, type RouteError, type Signed } from "./agent-config.ts";
import { discoverIngressCidrs, runtimeBlockedCidrs } from "./agent-ingress.ts";
import { maintenanceServer } from "./agent-maintenance.ts";
import { isOutage, outageTracker } from "./agent-outage.ts";
import { probeRunner } from "./agent-probe.ts";
import { revokeQueue } from "./agent-revokes.ts";
import { agentSettingsSchema, type AgentSettings } from "./agent-settings.ts";
import { followStream } from "./agent-stream-follower.ts";
import { certificateExpiry, hostCertificateMonitor } from "./agent-tls-check.ts";
import { usageLog } from "./agent-usage.ts";
import { writeAtomically } from "./atomic-write.ts";

/**
 * Apps-gateway agent serving Traefik. It follows the API's state stream (signed configuration
 * and access state on one long poll), verifies the signature and every invariant again, never
 * goes back to an older version, and keeps both in memory for the access check. Traefik's
 * dynamic file is replaced atomically, and only when routing changes. The last applied copies
 * are kept on disk, so the gateway keeps serving them when the API is unreachable or after a
 * restart.
 *
 * This module holds what the agent has applied and wires the parts together: the stream
 * follower, the auth and maintenance servers, probes, usage and sign-out reporting.
 */

export { agentSettingsSchema };

const routeErrorsKey = (errors: readonly RouteError[]) =>
  errors.map((error) => `${error.routeId}:${error.code}`).join(",");

export async function runAgent(settings: AgentSettings) {
  const stopping = new AbortController();
  const api = agentApi(settings, stopping.signal);
  const wait = (ms: number) => pause(ms, undefined, { signal: stopping.signal }).catch(() => {});
  const lastGood = join(settings.GATEWAY_STATE_DIR, "last-good.json");
  const lastAccess = join(settings.GATEWAY_STATE_DIR, "access.json");
  /** Signed deltas applied since `access.json`, one per line, replayed at boot. */
  const accessDeltas = join(settings.GATEWAY_STATE_DIR, "access-deltas.jsonl");
  const authUrl = (
    settings.GATEWAY_AUTH_URL ??
    `http://${settings.GATEWAY_MAINTENANCE_BIND}:${settings.GATEWAY_AUTH_PORT}`
  ).replace(/\/$/, "");
  const maintenanceUrl =
    settings.GATEWAY_MAINTENANCE_URL ?? `http://127.0.0.1:${settings.GATEWAY_MAINTENANCE_PORT}`;
  const options: RenderOptions = {
    authUrl,
    certResolver: settings.GATEWAY_CERT_RESOLVER,
    tlsMode: settings.GATEWAY_TLS_MODE,
    entryPoints: {
      internal: settings.GATEWAY_ENTRYPOINT_INTERNAL,
      wan: settings.GATEWAY_ENTRYPOINT_WAN,
    },
  };
  const writer = new TraefikWriter({
    path: settings.GATEWAY_DYNAMIC_FILE,
    render: (projection) => `${JSON.stringify(renderTraefik(projection, options), null, 2)}\n`,
    write: (path, contents) => writeAtomically(path, contents, 0o640),
  });
  writer.onWritten = () => settleRouting();
  let applied: GatewayConfig | null = null;
  let appliedSigned: Signed | null = null;
  /** The compiled policy of `applied`, swapped in one assignment. */
  let policy: PolicyTable | null = null;
  /** The newest signed configuration received (applied or refused), re-checked every tick. */
  let received: Signed | null = null;
  /** Quarantined routes of `applied`. */
  let quarantined: RouteError[] = [];
  /** What `applied` asks Traefik to route, and the newest version whose routing it does. */
  let desiredRouting: RoutingProjection | null = null;
  let routedVersion: number | null = null;
  /** As reported: quarantined routes, plus routes whose routing Traefik's file still lacks. */
  let routeErrors: RouteError[] = [];
  /**
   * Called when the policy or the file changes. A version counts as applied (acked and reported)
   * only once Traefik's file routes it; until then its routes answer 503 (`route_updating`).
   */
  function settleRouting() {
    if (!applied || !desiredRouting) return;
    if (writer.holds(desiredRouting)) routedVersion = applied.version;
    const unrouted: RouteError[] = [];
    if (writer.lastError) {
      const file = new Map(
        (writer.file?.routes ?? []).map((route) => [route.id, routeRoutingHash(route)]),
      );
      for (const route of desiredRouting.routes)
        if (file.get(route.id) !== routeRoutingHash(route))
          unrouted.push({ routeId: route.id, code: "routing_not_applied" });
    }
    const next = [...quarantined, ...unrouted].sort((a, b) => (a.routeId < b.routeId ? -1 : 1));
    const changed = routeErrorsKey(next) !== routeErrorsKey(routeErrors);
    routeErrors = next;
    if (changed && started) void report();
  }
  /** Set once the servers run: reports before that are left to the first tick. */
  let started = false;
  let lastError: string | null = null;
  let access: AccessIndex | null = null;
  let accessError: string | null = null;
  let identity: IdentitySigner | null = null;
  let identityError: string | null = null;
  const accessOutage = outageTracker();
  const configOutage = outageTracker();
  let ingressBlocks: ReturnType<typeof parseCidrList> | null = null;
  let ingressError: string | null = null;
  async function refreshIngress() {
    if (!settings.GATEWAY_INGRESS_POD_HOST) return;
    try {
      const hosts = [
        settings.GATEWAY_INGRESS_POD_HOST,
        settings.GATEWAY_TLS_PROBE.split(":")[0]!,
        new URL(authUrl).hostname,
        new URL(maintenanceUrl).hostname,
      ];
      const discovered = await discoverIngressCidrs(hosts);
      ingressBlocks = parseCidrList(
        runtimeBlockedCidrs([settings.GATEWAY_BLOCKED_CIDRS, discovered].filter(Boolean).join(",")),
      );
      ingressError = null;
    } catch {
      ingressBlocks = null;
      ingressError = "ingress_discovery_unavailable";
    }
  }
  const limiter = new TokenLimiter();
  const reservedLimiter = new ReservedLimiter();
  const usage = usageLog(api);
  const revokes = revokeQueue(api);
  /** Sign-out from `/_keyway/logout`: out of memory now, out of the API soon after. */
  function signOut(hash: string, expiresAt: number) {
    access?.sessions.delete(hash);
    local.delete(hash);
    tombstones.set(hash, expiresAt);
    revokes.add(hash);
  }
  /** Sessions signed in here, kept until a state issued after them includes or drops them. */
  const local = new Map<string, LocalSession>();

  /**
   * Verifies and applies a signed configuration: the policy swaps at once, Traefik's file follows
   * only when routing changed. `recheck` applies a held copy again, against the current local
   * conditions (ingress blocks); the same version is then only re-quarantined.
   */
  async function apply(signed: Signed, source: "api" | "disk" | "recheck") {
    // Whatever the API sent last, even an older version (refused below): it is not sent again.
    if (source === "api") received = signed;
    else if (source === "disk") received ??= signed;
    // Without proof of the ingress pods' own addresses nothing new is applied (see tick).
    if (settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks) return;
    const decision = acceptConfig(
      signed,
      applied?.version ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
      [
        runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
        ...(ingressBlocks ?? []).map((cidr) => cidr.text),
      ]
        .filter(Boolean)
        .join(","),
      settings.GATEWAY_WAN_ENABLED,
      settings.GATEWAY_ADMIN_SUFFIX,
    );
    if ("refused" in decision) {
      lastError = `${source === "disk" ? "disk" : "api"}: ${decision.refused}`;
      return;
    }
    const isNew = applied?.version !== decision.config.version;
    const quarantine = new Map(decision.quarantined.map((error) => [error.routeId, error.code]));
    policy = new PolicyTable(decision.config, quarantine);
    applied = decision.config;
    appliedSigned = signed;
    // A refusal is resolved; an ongoing API outage is not (the tick re-checks the held copy).
    if (!isOutage(lastError)) lastError = null;
    desiredRouting = routingProjection(decision.config, new Set(quarantine.keys()));
    writer.update(desiredRouting);
    quarantined = decision.quarantined;
    settleRouting();
    if (isNew) {
      if (source === "api") await writeAtomically(lastGood, JSON.stringify(signed));
      process.stdout.write(
        `Applied gateway configuration v${decision.config.version} (${source}${
          quarantined.length ? `, ${quarantined.length} route(s) quarantined` : ""
        }).\n`,
      );
    }
  }

  /** Deltas written to disk since the last full snapshot; many of them ask for a new one. */
  let deltasOnDisk = 0;
  let snapshotAt = 0;
  /** Sessions signed out here: gone from memory at once, kept out of later states until expiry. */
  const tombstones: Tombstones = new Map();
  const buryTombstones = (index: AccessIndex) => {
    const now = Date.now();
    for (const [hash, until] of tombstones)
      if (until <= now) tombstones.delete(hash);
      else index.sessions.delete(hash);
  };

  async function applyAccess(signed: SignedAccess, source: "api" | "disk") {
    const state = acceptAccess(
      signed,
      access?.generation ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
    );
    if (!state) {
      accessError = `${source}: access state refused`;
      return false;
    }
    const next = new AccessIndex(state);
    keepLocalSessions(next, local);
    buryTombstones(next);
    access = next;
    accessError = null;
    // A new signer per state: cached assertions never outlive the data they were made from.
    identity = identitySigner(state, settings.GATEWAY_AGENT_TOKEN, settings.KEYWAY_PUBLIC_ORIGIN);
    identityError = state.identityKey && !identity ? "identity_key_unusable" : null;
    if (source === "api") {
      await writeAtomically(lastAccess, JSON.stringify(signed));
      await rm(accessDeltas, { force: true });
      deltasOnDisk = 0;
      snapshotAt = Date.now();
    }
    return true;
  }

  /** Applies a signed delta in place; false when it does not fit (a full snapshot is needed). */
  async function applyAccessDelta(signed: SignedAccess, source: "api" | "disk") {
    const delta = acceptDelta(signed, settings.GATEWAY_CONFIG_PUBLIC_KEY);
    if (!delta || !access || !applyDelta(access, delta)) return false;
    settleLocalSessions(access, delta, local);
    buryTombstones(access);
    if (changesIdentities(delta)) {
      identity = identitySigner(
        access,
        settings.GATEWAY_AGENT_TOKEN,
        settings.KEYWAY_PUBLIC_ORIGIN,
      );
      identityError = access.identityKey && !identity ? "identity_key_unusable" : null;
    }
    accessError = null;
    if (source === "api") {
      // A torn last line (a crash mid-write) is skipped at boot; the state is then older, and
      // the stream sends what is missing.
      await appendFile(accessDeltas, `${JSON.stringify(signed)}\n`, { mode: 0o600 });
      deltasOnDisk += 1;
    }
    return true;
  }

  // Serve the last verified configuration and access state before the API answers.
  await refreshIngress();
  try {
    await apply(JSON.parse(await readFile(lastGood, "utf8")) as Signed, "disk");
    // Traefik may be running already: give it the routes before anything else.
    await writer.flush();
  } catch {
    process.stdout.write("No stored gateway configuration yet.\n");
  }
  try {
    await applyAccess(JSON.parse(await readFile(lastAccess, "utf8")) as SignedAccess, "disk");
    const lines = await readFile(accessDeltas, "utf8").catch(() => "");
    for (const line of lines.split("\n").filter(Boolean)) {
      let signed: SignedAccess;
      try {
        signed = JSON.parse(line) as SignedAccess;
      } catch {
        break;
      }
      if (!(await applyAccessDelta(signed, "disk"))) break;
      deltasOnDisk += 1;
    }
  } catch {
    process.stdout.write("No stored access state yet; denying until the API answers.\n");
  }

  const server = maintenanceServer(() => applied);
  server.listen(settings.GATEWAY_MAINTENANCE_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  const auth = authServer({
    settings,
    api,
    policy: () => policy,
    access: () => access,
    identity: () => identity,
    ingressBlocks: () => ingressBlocks,
    ingressError: () => ingressError,
    limiter,
    reservedLimiter,
    tombstones,
    local,
    usage,
    signOut,
  });
  auth.keepAliveTimeout = 65_000;
  auth.listen(settings.GATEWAY_AUTH_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  const startProbe = probeRunner({
    api,
    agentId: settings.GATEWAY_AGENT_ID,
    // Without proof of the ingress pods' own addresses, nothing is probed.
    blocked: () =>
      settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks
        ? null
        : [
            runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
            ...(ingressBlocks ?? []).map((cidr) => cidr.text),
          ]
            .filter(Boolean)
            .join(","),
  });

  const apiFailed = (accessMessage: string, configMessage: string) => {
    accessOutage.fail();
    configOutage.fail();
    accessError = accessMessage;
    // A refusal stays visible; only an earlier outage is replaced.
    if (!lastError || isOutage(lastError)) lastError = configMessage;
  };
  const apiAnswered = () => {
    accessOutage.ok();
    configOutage.ok();
    if (isOutage(accessError)) accessError = null;
    if (isOutage(lastError)) lastError = null;
  };
  const wanExpiry = hostCertificateMonitor(settings.GATEWAY_TLS_PROBE);
  async function report() {
    try {
      await fetch(`${api.base}/api/v1/gateway-agent/report`, {
        method: "POST",
        headers: { ...api.headers, "content-type": "application/json" },
        body: JSON.stringify({
          agentId: settings.GATEWAY_AGENT_ID,
          appliedVersion: routedVersion,
          ...(settings.KEYWAY_VERSION && { agentVersion: settings.KEYWAY_VERSION }),
          error:
            [
              ingressError,
              identityError,
              writer.lastError,
              !access
                ? "access_state_missing"
                : !access.fresh(Date.now())
                  ? "access_state_stale"
                  : null,
              // API-side outages count only once they outlast a rolling restart.
              isOutage(accessError) && !accessOutage.lasting() ? null : accessError,
              isOutage(lastError) && !configOutage.lasting() && applied ? null : lastError,
            ]
              .filter(Boolean)
              .join("; ")
              .slice(0, 500) || null,
          certificateNotAfter:
            settings.GATEWAY_TLS_MODE === "per-host"
              ? await wanExpiry(
                  writer.file?.routes
                    .filter((route) => route.ingress === "WAN")
                    .map((route) => route.host) ?? [],
                )
              : await certificateExpiry(settings.GATEWAY_TLS_PROBE, applied?.suffix ?? null),
          routeErrors,
        }),
        signal: AbortSignal.any([api.signal, AbortSignal.timeout(10_000)]),
      });
    } catch {
      /* Reported again next tick. */
    }
  }

  /** Heartbeat: local checks can change what may be served, so the held copies are re-checked. */
  async function tick() {
    await refreshIngress();
    await revokes.flush();
    if (appliedSigned) await apply(appliedSigned, "recheck");
    // Not applied yet (deferred without ingress proof, or refused): try it again.
    if (received && received !== appliedSigned) await apply(received, "recheck");
    await report();
  }

  let stopped = false;
  const stop = () => {
    stopped = true;
    stopping.abort();
    clearInterval(usageTimer);
    server.close();
    auth.close();
    server.closeAllConnections();
    auth.closeAllConnections();
  };
  started = true;
  void followStream({
    settings,
    api,
    wait,
    stopped: () => stopped,
    routedVersion: () => routedVersion,
    receivedVersion: () => received?.version ?? null,
    access: () => access,
    snapshotDue: () => deltasOnDisk >= 100 || (snapshotAt > 0 && Date.now() - snapshotAt > 600_000),
    applyConfig: (signed) => apply(signed, "api"),
    applyAccess: (signed) => applyAccess(signed, "api"),
    applyAccessDelta: (signed) => applyAccessDelta(signed, "api"),
    startProbe,
    accessError: (error) => {
      accessError = error;
    },
    apiFailed,
    apiAnswered,
  });
  const usageTimer = setInterval(() => void usage.flush(), 60_000);
  usageTimer.unref();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  while (!stopped) {
    await tick();
    await wait(settings.GATEWAY_POLL_SECONDS * 1000);
  }
  await writer.flush();
}

if (import.meta.main) await runAgent(agentSettingsSchema.parse(process.env));
