import type { z } from "@hono/zod-openapi";
import { inputAddress, routeHost, type RouteSuffixes } from "./suffixes.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import type { accessPolicySchema, appRouteInputSchema } from "./contracts.ts";
import {
  HOSTNAME_LABEL,
  parseGatewayConfig,
  RULE_PREFIX,
  TOKEN_HEADER,
  parseCidr,
  parseCidrList,
  RESERVED_LABELS,
  targetProblem,
} from "./gateway-config.ts";

export type AccessPolicy = z.infer<typeof accessPolicySchema>;
type RawInput = z.infer<typeof appRouteInputSchema>;
/** A route as stored and validated: `access` is the policy object. */
export type RouteInput = Omit<RawInput, "accessPolicy"> & {
  access: AccessPolicy;
  namespace?: string;
};

/** The input as stored. */
export function normalizeInput(raw: RawInput): RouteInput {
  const { accessPolicy, ...rest } = raw;
  return { ...rest, access: accessPolicy };
}

/** The stored policy of a route. */
export function storedPolicy(
  record: Pick<
    RouteRecord,
    "accessMode" | "membersEnabled" | "memberRolesOnly" | "externalsEnabled"
  >,
): AccessPolicy {
  return {
    mode: record.accessMode,
    externals: { enabled: record.externalsEnabled },
    members: { enabled: record.membersEnabled, rolesOnly: record.memberRolesOnly },
  };
}

/** The route columns for a policy. */
export function policyColumns(policy: AccessPolicy) {
  return {
    accessMode: policy.mode,
    membersEnabled: policy.members.enabled,
    externalsEnabled: policy.externals?.enabled ?? false,
    memberRolesOnly: policy.members.rolesOnly,
  };
}
type Client = Db | Prisma.TransactionClient;

export const routeInclude = {
  rules: { orderBy: { position: "asc" } },
  application: {
    include: {
      ownerRole: { select: { key: true } },
      roles: { include: { role: true } },
      directoryRoles: { include: { role: true } },
    },
  },
} as const;
export type RouteRecord = Prisma.AppRouteGetPayload<{ include: typeof routeInclude }>;

type UpstreamColumns = Pick<
  RouteRecord,
  "upstreamScheme" | "upstreamHost" | "upstreamPort" | "upstreamInsecure"
>;

/** The stored IP upstream. */
export function storedUpstream(record: UpstreamColumns) {
  return {
    scheme: record.upstreamScheme as "http" | "https",
    host: record.upstreamHost,
    port: record.upstreamPort,
    insecure: record.upstreamInsecure,
  };
}

/** Columns for a route's IP upstream. */
export function targetColumns(input: Pick<RouteInput, "upstream">) {
  return {
    upstreamScheme: input.upstream.scheme,
    upstreamHost: input.upstream.host,
    upstreamPort: input.upstream.port,
    upstreamInsecure: input.upstream.scheme === "https" && input.upstream.insecure,
  };
}

export function routeView(record: RouteRecord, suffixes: RouteSuffixes | null) {
  return {
    id: record.id,
    revision: record.revision,
    applicationId: record.applicationId,
    name: record.application.name,
    hostnameLabel: record.hostnameLabel,
    zone: record.zone,
    namespace: record.namespace,
    ingress: record.ingress,
    hostname: suffixes ? routeHost(suffixes, record) : (record.customHost ?? record.hostnameLabel),
    customHost: record.customHost,
    upstream: storedUpstream(record),
    enabled: record.enabled,
    accessPolicy: storedPolicy(record),
    accessRoles: record.application.roles.map((row) => row.role.key),
    sourceAllowlist: record.sourceAllowlist,
    listed: record.application.listed,
    directoryRoles: record.application.directoryRoles.map((row) => row.role.key),
    category: record.application.category,
    rules: record.rules.map((rule) => ({
      id: rule.id,
      prefix: rule.prefix,
      methods: rule.methods as NonNullable<RouteInput["rules"]>[number]["methods"],
      mode: rule.mode,
      audience: rule.audience ?? "ANY",
    })),
    tokenHeader: record.tokenHeader,
    lease: record.leaseKind
      ? {
          kind: record.leaseKind,
          expiresAt: record.leaseExpiresAt?.toISOString() ?? null,
          lastSeenAt: record.lastSeenAt?.toISOString() ?? null,
          device: record.leaseDevice,
        }
      : null,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export type InputProblem =
  | import("./personal-prefix.ts").PrefixProblem
  | "prefix_changed"
  | "label_is_prefix"
  | "zones_disabled"
  | "zone_needs_owner"
  | "infra_unavailable"
  | "infra_owner_admin_only"
  | "infra_sign_in_required"
  | "zone_custom_host"
  | "invalid_hostname"
  | "reserved_hostname"
  | "custom_host_not_allowed"
  | "not_ip"
  | "blocked_target"
  | "network_not_approved"
  | "invalid_source_allowlist"
  | "unknown_role"
  | "roles_required"
  | "audience_required"
  | "invalid_rule"
  | "duplicate_rule"
  | "invalid_token_header";

/**
 * Checks a complete route against the approved networks, blocked ranges and known roles.
 * Returns the normalized client allowlist, or the first problem.
 */
export async function checkRouteInput(
  db: Client,
  input: RouteInput,
  options: {
    suffixes: RouteSuffixes;
    authHost: string;
    blocked: string | undefined;
    allowAnyUpstream?: boolean;
  },
): Promise<{ sourceAllowlist: string[] } | { problem: InputProblem }> {
  const host = routeHost(options.suffixes, inputAddress(input));
  if (!host || !HOSTNAME_LABEL.test(input.hostnameLabel) || host.length > 253)
    return { problem: "invalid_hostname" };
  if (RESERVED_LABELS.has(input.hostnameLabel) || host === options.authHost)
    return { problem: "reserved_hostname" };
  const networks = (await db.upstreamNetwork.findMany({ select: { cidr: true } }))
    .map((network) => parseCidr(network.cidr))
    .filter((network) => network !== null);
  const target = targetProblem(
    input.upstream.host,
    networks,
    parseCidrList(options.blocked),
    options.allowAnyUpstream,
  );
  if (target) return { problem: target };
  const sourceAllowlist: string[] = [];
  for (const value of input.sourceAllowlist) {
    const parsed = parseCidr(
      value.includes("/") ? value : `${value}/${value.includes(":") ? 128 : 32}`,
    );
    if (!parsed) return { problem: "invalid_source_allowlist" };
    if (!sourceAllowlist.includes(parsed.text)) sourceAllowlist.push(parsed.text);
  }
  // Signing in needs someone who may sign in; members limited to roles need a role.
  if (
    input.access.mode === "SIGN_IN" &&
    !input.access.members.enabled &&
    !input.access.externals?.enabled
  )
    return { problem: "audience_required" };
  if (
    input.access.members.enabled &&
    input.access.members.rolesOnly &&
    input.accessRoles.length === 0
  )
    return { problem: "roles_required" };
  const seen = new Set<string>();
  for (const rule of input.rules ?? []) {
    if (
      !RULE_PREFIX.test(rule.prefix) ||
      rule.prefix === "/_keyway" ||
      rule.prefix.startsWith("/_keyway/") ||
      rule.prefix.split("/").some((part) => part === "." || part === "..")
    )
      return { problem: "invalid_rule" };
    const key = `${rule.prefix} ${[...new Set(rule.methods)].sort().join(",")}`;
    if (seen.has(key)) return { problem: "duplicate_rule" };
    seen.add(key);
  }
  if (input.tokenHeader != null && !TOKEN_HEADER.test(input.tokenHeader))
    return { problem: "invalid_token_header" };
  const keys = [...new Set([...input.accessRoles, ...input.directoryRoles])];
  if ((await db.role.count({ where: { key: { in: keys } } })) !== keys.length)
    return { problem: "unknown_role" };
  return { sourceAllowlist };
}

/**
 * The application that lists the route and carries its member roles. The roles are kept
 * in every mode (so switching loses nothing) but only enforced while members are limited to
 * them; 免登入 routes are bookmarks in the app list.
 */
export function applicationData(input: RouteInput, suffixes: RouteSuffixes) {
  return {
    name: input.name,
    category: input.category,
    url: `https://${routeHost(suffixes, inputAddress(input))}/`,
    type: input.access.mode === "PUBLIC" ? ("BOOKMARK" as const) : ("FORWARD_AUTH" as const),
    enabled: input.enabled,
    listed: input.listed,
    anyAccount: input.access.members.enabled && !input.access.members.rolesOnly,
  };
}

/** Rows for a route's rules, in order; replaces the existing ones. */
export function ruleRows(input: RouteInput) {
  return {
    deleteMany: {},
    create: (input.rules ?? []).map((rule, position) => ({
      prefix: rule.prefix,
      methods: [...new Set(rule.methods)].sort(),
      mode: rule.mode,
      audience: rule.audience ?? "ANY",
      position,
    })),
  };
}

/** The last published configuration, parsed. */
export async function latestPublished(db: Client) {
  const latest = await db.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
  if (!latest) return null;
  return { ...latest, config: parseGatewayConfig(JSON.parse(latest.body)) };
}
