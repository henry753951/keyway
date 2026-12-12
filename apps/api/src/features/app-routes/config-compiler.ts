import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  canonicalJson,
  configIssues,
  gatewayConfigSchema,
  parseCidrList,
  parseGatewayConfig,
  signConfig,
  type GatewayConfig,
  type GatewayRoute,
  type GatewayUpstream,
  type Requirement,
} from "./gateway-config.ts";
import { routeHost, routeSuffixes, type RouteSuffixes } from "./suffixes.ts";

/**
 * The gateway configuration follows the database: a change commits its rows (and a
 * GatewayConfigChange), then one compiler signs the whole desired configuration for every change
 * committed so far, as a new version when anything differs (config-changes.ts). There is no
 * draft state and no separate publish step.
 */

type Client = Db | Prisma.TransactionClient;
type Desired = Omit<GatewayConfig, "format" | "version" | "issuedAt">;

const RULE_REQUIREMENTS = {
  PUBLIC: "PUBLIC",
  SSO: "SIGN_IN",
  SSO_OR_TOKEN: "SIGN_IN_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<"PUBLIC" | "SSO" | "SSO_OR_TOKEN" | "TOKEN", Requirement>;

type TargetColumns = {
  upstreamScheme: string;
  upstreamHost: string;
  upstreamPort: number;
  upstreamInsecure: boolean;
};

/** A stored route's target as signed. */
export function routeUpstream(route: TargetColumns): GatewayUpstream {
  return {
    scheme: route.upstreamScheme as "http" | "https",
    host: route.upstreamHost,
    port: route.upstreamPort,
    insecure: route.upstreamInsecure,
  };
}

/**
 * A stored route's policy as signed: its own requirement, whether members may sign in and its
 * path rules.
 * Member roles travel in the access state, not here.
 */
export function signedPolicy(route: {
  accessMode: "PUBLIC" | "SIGN_IN";
  membersEnabled: boolean;
  externalsEnabled?: boolean;
  rules: {
    id: string;
    prefix: string;
    methods: string[];
    mode: keyof typeof RULE_REQUIREMENTS;
    audience?: "ANY" | "MEMBERS" | "EXTERNALS";
  }[];
}): Pick<GatewayRoute, "access" | "rules"> {
  return {
    access: {
      mode: route.accessMode,
      members: route.membersEnabled,
      externals: route.externalsEnabled ?? false,
    },
    rules: route.rules.map((rule) => ({
      id: rule.id,
      prefix: rule.prefix,
      methods: [...rule.methods].sort() as GatewayRoute["rules"][number]["methods"],
      requirement: RULE_REQUIREMENTS[rule.mode],
      audience: rule.audience ?? "ANY",
    })),
  };
}

/**
 * What the gateway should serve right now, without version or time. `only` limits it to some
 * routes (to check a change before it commits).
 */
export async function desiredConfig(
  db: Client,
  suffixes: RouteSuffixes,
  allowAnyUpstream = false,
  only?: readonly string[],
): Promise<Desired> {
  const [networks, routes] = await Promise.all([
    db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" }, select: { cidr: true } }),
    db.appRoute.findMany({
      ...(only ? { where: { id: { in: [...only] } } } : {}),
      orderBy: [{ hostnameLabel: "asc" }, { zone: "asc" }, { namespace: "asc" }],
      include: { rules: { orderBy: { position: "asc" } } },
    }),
  ]);
  // A route whose custom host has left the allow-list is not served, and does not block saves
  // of its other fields (no configuration issue for it); its row stays until an administrator
  // changes or clears the host.
  const served = routes.filter(
    (route) =>
      !!routeHost(suffixes, route) &&
      (route.customHost === null || suffixes.custom.includes(route.customHost)),
  );
  // The allow-listed custom hosts the served routes use.
  const customHosts = [
    ...new Set(
      served.map((route) => route.customHost).filter((host): host is string => host !== null),
    ),
  ].sort();
  return {
    suffix: suffixes.wan,
    ...(suffixes.zones && {
      zones: true as const,
      ...(suffixes.infra && { infraSuffix: suffixes.infra }),
    }),
    // Sent only when it differs, so agents without the field keep accepting the config.
    ...(suffixes.internal !== suffixes.wan ? { internalSuffix: suffixes.internal } : {}),
    ...(customHosts.length ? { customHosts } : {}),
    allowAnyUpstream,
    networks: networks.map((network) => network.cidr),
    routes: served.map((route): GatewayRoute => ({
      id: route.id,
      host: routeHost(suffixes, route),
      enabled: route.enabled,
      ingress: route.ingress,
      upstream: routeUpstream(route),
      ...signedPolicy(route),
      sourceAllowlist: route.sourceAllowlist,
      tokenHeader: route.tokenHeader,
    })),
  };
}

/** The served content of a signed configuration: everything but version and time. */
export function servedContent(config: GatewayConfig): Desired {
  const { format: _format, version: _version, issuedAt: _issuedAt, ...content } = config;
  return content;
}

/** A change would leave the configuration unusable; nothing was saved. */
export class ConfigInvalidError extends Error {
  readonly problem: string;
  readonly routeId: string | null;
  constructor(problem: string, routeId: string | null) {
    super(`Gateway configuration rejected: ${routeId ? `${routeId}: ` : ""}${problem}`);
    this.problem = problem;
    this.routeId = routeId;
  }
}

export type Compiled = {
  /** The newest signed version after this change; null while the gateway is not configured. */
  version: number | null;
  /** A new version was signed. */
  signed: boolean;
  /** Routes left out because they break a rule this change did not touch, with the reason. */
  skipped: { routeId: string; code: string }[];
};

/**
 * Settles which routes the next configuration serves. Global problems, and problems of the
 * routes this change touched, refuse the change. A route this change did not touch that no
 * longer passes (say, an operator blocked its address since) is left out, so one stale route
 * never freezes everyone else's changes; the sync status reports it.
 */
export function settle(
  desired: Desired,
  blocked: string | undefined,
  touched: readonly string[],
): { config: Desired; skipped: Compiled["skipped"] } {
  const blocks = parseCidrList(blocked);
  const issues = configIssues(desired, blocks);
  if (issues.global.length) throw new ConfigInvalidError(issues.global[0]!, null);
  const own = issues.routes.find((issue) => touched.includes(issue.routeId));
  if (own) throw new ConfigInvalidError(own.code, own.routeId);
  const skipped = new Map<string, string>();
  for (const issue of issues.routes)
    if (!skipped.has(issue.routeId)) skipped.set(issue.routeId, issue.code);
  return {
    config: { ...desired, routes: desired.routes.filter((route) => !skipped.has(route.id)) },
    skipped: [...skipped].map(([routeId, code]) => ({ routeId, code })),
  };
}

/**
 * Checks a change before it commits, without the compile lock: the gateway-wide rules and the
 * rules of the routes it touched, as settle() would apply them. Throws ConfigInvalidError. The
 * compile that follows the commit leaves out any route that a concurrent change made invalid.
 */
export async function checkChange(
  tx: Prisma.TransactionClient,
  config: Config,
  touched: readonly string[],
): Promise<void> {
  const suffixes = routeSuffixes(config);
  if (!suffixes || !compilable(config)) return;
  const desired = await desiredConfig(tx, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM, touched);
  settle(desired, config.GATEWAY_BLOCKED_CIDRS, touched);
}

/** Whether the API can sign configurations: a suffix, the signing key and the agent token. */
export function compilable(config: Config): boolean {
  return Boolean(
    routeSuffixes(config) && config.GATEWAY_CONFIG_SIGNING_KEY && config.GATEWAY_AGENT_TOKEN,
  );
}

export async function latestVersion(db: Client): Promise<number | null> {
  return (
    (
      await db.gatewayConfigVersion.findFirst({
        orderBy: { version: "desc" },
        select: { version: true },
      })
    )?.version ?? null
  );
}

/**
 * Compiles the desired configuration inside the caller's transaction and signs a new version
 * when the served content differs from the newest one. A transaction-scoped advisory lock
 * serializes compiles across replicas; read committed after the lock sees every earlier commit,
 * so the newest version always contains every committed change. Throws ConfigInvalidError.
 */
export async function compileInTx(
  tx: Prisma.TransactionClient,
  config: Config,
  options: { actorId: string | null; touched: readonly string[] },
  now = new Date(),
): Promise<Compiled> {
  const suffixes = routeSuffixes(config);
  const signingKey = config.GATEWAY_CONFIG_SIGNING_KEY;
  if (!suffixes || !signingKey || !compilable(config))
    return { version: await latestVersion(tx), signed: false, skipped: [] };
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('gateway_config'))::text`;
  const desired = await desiredConfig(tx, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM);
  const { config: content, skipped } = settle(
    desired,
    config.GATEWAY_BLOCKED_CIDRS,
    options.touched,
  );
  const latest = await tx.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
  const previous = latest ? publishedContent(latest.body) : null;
  if (latest && previous === canonicalJson(content))
    return { version: latest.version, signed: false, skipped };
  const version = (latest?.version ?? 0) + 1;
  const body = canonicalJson(
    gatewayConfigSchema.parse({ format: 2, version, issuedAt: now.toISOString(), ...content }),
  );
  await tx.gatewayConfigVersion.create({
    data: { version, body, signature: signConfig(body, signingKey), publishedBy: options.actorId },
  });
  return { version, signed: true, skipped };
}

/** The canonical served content of a stored body; null when it cannot be read (then re-sign). */
function publishedContent(body: string): string | null {
  try {
    return canonicalJson(servedContent(parseGatewayConfig(JSON.parse(body))));
  } catch {
    return null;
  }
}

export type UnappliedChanges = {
  /** Suffixes, networks or the upstream policy differ. */
  global: boolean;
  routes: { routeId: string; host: string; kind: "added" | "removed" | "changed" }[];
};

/**
 * What the desired configuration would change against the newest signed one: before auto-apply
 * these were saved but unpublished drafts. Used by the cutover check.
 */
export function unappliedChanges(
  published: GatewayConfig | null,
  desired: Desired,
): UnappliedChanges {
  const before = published ? servedContent(published) : null;
  const global =
    !before ||
    canonicalJson({ ...before, routes: [] }) !== canonicalJson({ ...desired, routes: [] });
  const old = new Map((before?.routes ?? []).map((route) => [route.id, route]));
  const routes: UnappliedChanges["routes"] = [];
  for (const route of desired.routes) {
    const previous = old.get(route.id);
    old.delete(route.id);
    if (!previous) routes.push({ routeId: route.id, host: route.host, kind: "added" });
    else if (canonicalJson(previous) !== canonicalJson(route))
      routes.push({ routeId: route.id, host: route.host, kind: "changed" });
  }
  for (const route of old.values())
    routes.push({ routeId: route.id, host: route.host, kind: "removed" });
  return { global: global && (Boolean(before) || desired.routes.length > 0), routes };
}
