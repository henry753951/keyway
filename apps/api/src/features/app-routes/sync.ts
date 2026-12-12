import { createHash } from "node:crypto";
import type { Db } from "../../lib/db.ts";
import { currentGeneration } from "../gateway/access-state.ts";
import {
  canonicalJson,
  cidrContains,
  parseCidr,
  parseGatewayConfig,
  type Cidr,
  type GatewayConfig,
} from "./gateway-config.ts";
import { AGENT_ONLINE_MS } from "./probe.ts";

/**
 * Where the gateways stand for one viewer: the newest configuration and access generation,
 * what every agent acked on its stream, and which of the viewer's routes are not served. A
 * saved change is in effect once every online agent holds its receipt's version and generation.
 */

export type GatewaySync = {
  cursor: string;
  configVersion: number | null;
  configAt: string | null;
  generation: number;
  agents: {
    agentId: string;
    online: boolean;
    appliedVersion: number | null;
    accessGeneration: number | null;
    lastSeenAt: string;
    lastError: string | null;
    routeErrors: { routeId: string; code: string }[];
    agentVersion: string | null;
  }[];
  notServed: { routeId: string; code: string }[];
};

/** How long one `GET …/sync?since=` waits for a change. */
export const SYNC_WAIT_MS = 20_000;
const SYNC_POLL_MS = 250;

const ROUTE_ERROR = /^[a-z_]{1,40}$/;

function routeErrorsOf(raw: unknown, visible: ReadonlySet<string>) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const { routeId, code } = item as { routeId?: unknown; code?: unknown };
    return typeof routeId === "string" &&
      visible.has(routeId) &&
      typeof code === "string" &&
      ROUTE_ERROR.test(code)
      ? [{ routeId, code }]
      : [];
  });
}

/** A route that exists but is not in the newest configuration was left out by the compiler. */
const NOT_IN_CONFIG = "invalid_config";
/** Left out because no approved network covers its address (say, the network was removed). */
const OUTSIDE_NETWORKS = "network_not_approved";

/**
 * Routes missing from the newest configuration, with why: outside the approved networks (as
 * that configuration lists them), or otherwise left out by the compiler.
 */
async function notServed(
  db: Db,
  visibleRouteIds: readonly string[],
  latest: Pick<GatewayConfig, "routes" | "networks" | "allowAnyUpstream">,
) {
  const served = new Set(latest.routes.map((route) => route.id));
  const missing = visibleRouteIds.filter((id) => !served.has(id));
  if (!missing.length) return [];
  const addresses = latest.allowAnyUpstream
    ? []
    : await db.appRoute.findMany({
        where: { id: { in: missing } },
        select: { id: true, upstreamHost: true },
      });
  const approved = latest.networks
    .map(parseCidr)
    .filter((network): network is Cidr => network !== null);
  const outside = new Set(
    addresses
      .filter((route) => !approved.some((network) => cidrContains(network, route.upstreamHost)))
      .map((route) => route.id),
  );
  return missing.map((routeId) => ({
    routeId,
    code: outside.has(routeId) ? OUTSIDE_NETWORKS : NOT_IN_CONFIG,
  }));
}

export async function gatewaySync(
  db: Db,
  visibleRouteIds: readonly string[],
  now = Date.now(),
): Promise<GatewaySync> {
  const visible = new Set(visibleRouteIds);
  const [latest, generation, reports] = await Promise.all([
    db.gatewayConfigVersion.findFirst({
      orderBy: { version: "desc" },
      select: { version: true, body: true, createdAt: true },
    }),
    currentGeneration(db),
    db.gatewayAgentReport.findMany({ orderBy: { agentId: "asc" } }),
  ]);
  let served: GatewayConfig | null = null;
  if (latest)
    try {
      served = parseGatewayConfig(JSON.parse(latest.body));
    } catch {
      served = null;
    }
  const content = {
    configVersion: latest?.version ?? null,
    configAt: latest?.createdAt.toISOString() ?? null,
    generation,
    agents: reports.map((report) => ({
      agentId: report.agentId,
      online: now - report.lastSeenAt.getTime() < AGENT_ONLINE_MS,
      appliedVersion: report.appliedVersion,
      accessGeneration: report.accessGeneration === null ? null : Number(report.accessGeneration),
      lastSeenAt: report.lastSeenAt.toISOString(),
      lastError: report.lastError,
      routeErrors: routeErrorsOf(report.routeErrors, visible),
      agentVersion: report.agentVersion,
    })),
    notServed: served ? await notServed(db, visibleRouteIds, served) : [],
  };
  // lastSeenAt moves with every ack; only what a status page shows decides the cursor.
  const cursor = createHash("sha256")
    .update(
      canonicalJson({
        ...content,
        agents: content.agents.map(({ lastSeenAt: _lastSeenAt, ...agent }) => agent),
      }),
    )
    .digest("base64url")
    .slice(0, 22);
  return { cursor, ...content };
}

/**
 * The long poll: answers as soon as the status differs from `since`, or null after `waitMs`.
 * It reads a few small rows every 250 ms while someone waits; nothing is written.
 */
export async function waitForSync(
  db: Db,
  visibleRouteIds: readonly string[],
  since: string | null,
  signal: AbortSignal,
  waitMs = SYNC_WAIT_MS,
): Promise<GatewaySync | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const sync = await gatewaySync(db, visibleRouteIds);
    if (sync.cursor !== since) return sync;
    if (signal.aborted || Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, SYNC_POLL_MS));
  }
}
