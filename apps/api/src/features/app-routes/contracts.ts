import { z } from "@hono/zod-openapi";
import { DEFAULT_CATEGORY } from "../admin/app-categories.ts";
import { PROBE_PATH, TCP_CODES, TLS_CODES, WEBSOCKET_CODES } from "./probe-check.ts";

const zoneSchema = z.enum(["LAB", "INFRA", "MEMBER"]);
const roleKeys = z.array(z.string().min(1).max(64)).max(32);
/** The 我的應用 category the route's app is listed under. */
const category = z.string().trim().min(1).max(80);

export const upstreamSchema = z
  .object({
    scheme: z.enum(["http", "https"]),
    host: z.string().trim().min(2).max(45),
    port: z.number().int().min(1).max(65535),
    /** HTTPS upstream with a self-signed certificate. */
    insecure: z.boolean(),
  })
  .strict()
  .openapi("AppRouteUpstream");

export const appRouteRuleSchema = z
  .object({
    /** Starts with "/", no trailing "/"; covers the path itself and everything below it. */
    prefix: z.string().trim().min(2).max(200),
    /** Empty means every method. */
    methods: z.array(z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])).max(7),
    /** What the path needs: PUBLIC, sign-in (SSO), sign-in or an access token, or a token. */
    mode: z.enum(["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"]),
    audience: z.enum(["ANY", "MEMBERS", "EXTERNALS"]).default("ANY"),
  })
  .strict()
  .openapi("AppRouteRule");

/**
 * Who may open a route. `mode`: PUBLIC (免登入: anyone; members may still sign in and then
 * arrive with identity) or SIGN_IN. `members`: accounts may sign in, all of them or only the
 * route's roles (`accessRoles`).
 */
export const accessPolicySchema = z
  .object({
    mode: z.enum(["PUBLIC", "SIGN_IN"]),
    externals: z.object({ enabled: z.boolean() }).strict().default({ enabled: false }),
    members: z.object({ enabled: z.boolean(), rolesOnly: z.boolean() }).strict(),
  })
  .strict()
  .openapi("AppRouteAccessPolicy");

/** RouteSnapshot v1: a route as its editor sees it, at one revision (see route-snapshot.ts). */
export const routeSnapshotSchema = z
  .object({
    v: z.literal(1),
    zone: zoneSchema.default("LAB"),
    namespace: z.string().default(""),
    name: z.string(),
    hostnameLabel: z.string(),
    ingress: z.enum(["INTERNAL", "WAN"]),
    /** Added with custom hosts; older revisions read as null. */
    customHost: z.string().nullable().default(null),
    upstream: upstreamSchema,
    enabled: z.boolean(),
    access: accessPolicySchema,
    accessRoles: z.array(z.string()),
    sourceAllowlist: z.array(z.string()),
    listed: z.boolean(),
    directoryRoles: z.array(z.string()),
    category: z.string(),
    rules: z.array(appRouteRuleSchema),
    tokenHeader: z.string().nullable(),
  })
  .openapi("AppRouteSnapshot");

export const appRouteInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    hostnameLabel: z.string().trim().toLowerCase().min(1).max(63),
    zone: zoneSchema.optional(),
    /** New routes are public (WAN) unless asked otherwise; existing routes keep theirs. */
    ingress: z.enum(["INTERNAL", "WAN"]).default("WAN"),
    /**
     * Serve the route at this exact host instead of `<hostnameLabel>.<suffix>`; null for none. Only
     * administrators may set or change it, and only to a host the operator allows (`customHosts`
     * in the overview).
     */
    customHost: z.string().trim().toLowerCase().min(1).max(253).nullable().optional(),
    /** The IP upstream. */
    upstream: upstreamSchema,
    enabled: z.boolean(),
    /** Who may open it. */
    accessPolicy: accessPolicySchema,
    /** The member roles, when `accessPolicy.members.rolesOnly`. */
    accessRoles: roleKeys,
    /** Client networks allowed to connect; empty means anywhere. */
    sourceAllowlist: z.array(z.string().trim().max(49)).max(64),
    /** Shown in the app list, to the directory roles below. */
    listed: z.boolean(),
    directoryRoles: roleKeys,
    category: category.default(DEFAULT_CATEGORY),
    /** Paths with their own access mode; the longest matching prefix wins. */
    rules: z.array(appRouteRuleSchema).max(50).optional(),
    /** Where access tokens are read: null for `Authorization: Bearer`. */
    tokenHeader: z.string().trim().max(64).nullable().optional(),
    /** Opt in at creation. Temporary routes expire after two minutes without a heartbeat.
     * Service routes keep a last-seen time but never expire. */
    lease: z.enum(["temporary", "service"]).optional(),
    leaseDevice: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .openapi("AppRouteInput");

export const updateAppRouteSchema = appRouteInputSchema
  .omit({ lease: true, leaseDevice: true })
  .partial()
  .extend({
    expectedRevision: z.number().int().positive(),
    ingress: z.enum(["INTERNAL", "WAN"]).optional(),
    category: category.optional(),
  })
  .strict()
  .openapi("UpdateAppRoute");

export const appRouteLeaseSchema = z
  .object({
    kind: z.enum(["TEMPORARY", "SERVICE"]),
    /** TEMPORARY: deleted after this unless a heartbeat arrives first; null for SERVICE. */
    expiresAt: z.iso.datetime().nullable(),
    lastSeenAt: z.iso.datetime().nullable(),
    device: z.string().nullable(),
  })
  .openapi("AppRouteLease");

export const routeGoneSchema = z
  .object({
    error: z.literal("route_deleted"),
    /** `deleted`: someone deleted it (web or CLI); `lease_expired`: heartbeats stopped. */
    reason: z.enum(["deleted", "lease_expired"]),
  })
  .openapi("AppRouteGone");

/** Deprecated: publishing is gone, so the version is ignored. Kept for older CLIs. */
export const publishSchema = z
  .object({ expectedVersion: z.number().int().positive().nullable().optional() })
  .openapi("PublishGatewayConfig");

export const publishedSchema = z
  .object({ version: z.number().int(), routes: z.number().int() })
  .openapi("PublishedGatewayConfig");

export const appRouteSchema = z
  .object({
    id: z.uuid(),
    revision: z.number().int().positive(),
    applicationId: z.uuid(),
    name: z.string(),
    hostnameLabel: z.string(),
    /** Where it is served: `customHost` when set, otherwise `<hostnameLabel>.<suffix>`. */
    hostname: z.string(),
    zone: zoneSchema,
    namespace: z.string(),
    customHost: z.string().nullable(),
    ingress: z.enum(["INTERNAL", "WAN"]),
    upstream: upstreamSchema,
    enabled: z.boolean(),
    accessPolicy: accessPolicySchema,
    accessRoles: z.array(z.string()),
    sourceAllowlist: z.array(z.string()),
    listed: z.boolean(),
    directoryRoles: z.array(z.string()),
    category: z.string(),
    rules: z.array(appRouteRuleSchema.extend({ id: z.uuid() })),
    tokenHeader: z.string().nullable(),
    lease: appRouteLeaseSchema.nullable(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("AppRoute");

export const upstreamNetworkSchema = z
  .object({
    id: z.uuid(),
    cidr: z.string(),
    label: z.string(),
    routes: z.number().int(),
  })
  .openapi("UpstreamNetwork");

export const networkInputSchema = z
  .object({ cidr: z.string().trim().min(3).max(49), label: z.string().trim().min(1).max(80) })
  .strict()
  .openapi("UpstreamNetworkInput");

export const gatewayAgentSchema = z
  .object({
    agentId: z.string(),
    appliedVersion: z.number().int().nullable(),
    lastSeenAt: z.iso.datetime(),
    lastError: z.string().nullable(),
    certificateNotAfter: z.iso.datetime().nullable(),
    /** Reported within the last two minutes. */
    online: z.boolean(),
    /** The Keyway release the agent runs; null from agents that do not say. */
    agentVersion: z.string().nullable(),
  })
  .openapi("GatewayAgent");

/**
 * What a saved change needs at the gateways to be in effect: agents that applied this
 * configuration version and hold this access generation serve it.
 */
export const changeReceiptSchema = z
  .object({
    /** The route revision the change created (the current one when nothing changed). */
    revision: z.number().int().positive(),
    /**
     * The configuration version that contains the change. Null while the gateway is not
     * configured, or (rarely) while the change is still waiting for its compile: then the newest
     * version in the sync status takes over.
     */
    configVersion: z.number().int().positive().nullable(),
    generation: z.number().int().nonnegative(),
    /** The change's sequence (null when nothing changed); compiles include changes in bursts. */
    change: z.number().int().positive().nullable().optional(),
  })
  .openapi("RouteChangeReceipt");

export const appRouteChangedSchema = appRouteSchema
  .extend({ receipt: changeReceiptSchema })
  .openapi("AppRouteChanged");

export const routeConflictSchema = z
  .object({
    error: z.literal("route_revision_conflict"),
    /** Fields someone else changed since `expectedRevision` that this save changes too. */
    conflictingFields: z.array(z.string()),
    /** Who saved the newest of those changes; null for the system or a deleted account. */
    by: z.object({ name: z.string() }).nullable(),
    at: z.iso.datetime().nullable(),
  })
  .openapi("AppRouteConflict");

export const configInvalidSchema = z
  .object({
    error: z.literal("gateway_config_invalid"),
    /** A fixed problem code, e.g. `network_not_approved`. */
    problem: z.string(),
    /** The route the problem is about; null for gateway-wide problems. */
    routeId: z.uuid().nullable(),
  })
  .openapi("GatewayConfigInvalid");

export const gatewaySyncSchema = z
  .object({
    /** Opaque; pass as `since` to wait for the next change. */
    cursor: z.string(),
    /** The newest signed configuration; null before the first one or while not configured. */
    configVersion: z.number().int().nullable(),
    configAt: z.iso.datetime().nullable(),
    generation: z.number().int().nonnegative(),
    agents: z.array(
      z.object({
        agentId: z.string(),
        /** Reported within the last two minutes. */
        online: z.boolean(),
        appliedVersion: z.number().int().nullable(),
        accessGeneration: z.number().int().nullable(),
        lastSeenAt: z.iso.datetime(),
        lastError: z.string().nullable(),
        /** This viewer's routes the agent does not serve, and why (e.g. `wan_disabled`). */
        routeErrors: z.array(z.object({ routeId: z.uuid(), code: z.string() })),
        /** The Keyway release the agent runs; null from agents that do not say. */
        agentVersion: z.string().nullable(),
      }),
    ),
    /** This viewer's routes left out of the newest configuration, and why. */
    notServed: z.array(z.object({ routeId: z.uuid(), code: z.string() })),
  })
  .openapi("GatewaySync");

export const revertRouteSchema = z
  .object({
    toRevision: z.number().int().positive(),
    /** The route's current revision; anything else answers 409. */
    expectedRevision: z.number().int().positive(),
  })
  .strict()
  .openapi("RevertAppRoute");

export const routeRevisionSchema = z
  .object({
    revision: z.number().int().positive(),
    /** Fields this revision changed; empty for the first one. */
    changed: z.array(z.string()),
    source: z.enum(["WEB", "REVERT", "SYSTEM", "MIGRATION", "API"]),
    actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    createdAt: z.iso.datetime(),
    /** The route as it was saved; null when it cannot be read any more. */
    snapshot: routeSnapshotSchema.nullable(),
  })
  .openapi("AppRouteRevision");

export const routeHistorySchema = z
  .object({
    revisions: z.array(routeRevisionSchema),
    /** Pass as `cursor` for older revisions; null at the end. */
    nextCursor: z.number().int().nullable(),
  })
  .openapi("AppRouteHistory");

export const appRoutesOverviewSchema = z
  .object({
    /** Publishing needs the suffix, signing key and agent token. */
    configured: z.boolean(),
    wanAddress: z.ipv4().nullable(),
    wanConfigured: z.boolean(),
    allowAnyUpstream: z.boolean(),
    suffix: z.string().nullable(),
    /** Suffix for INTERNAL routes; equals `suffix` when no separate one is configured. */
    internalSuffix: z.string().nullable(),
    infraSuffix: z.string().nullable(),
    zonesEnabled: z.boolean(),
    zonesAllowed: z.boolean(),
    namespace: z.string(),
    /** Hosts an administrator may give a route (APP_ROUTE_CUSTOM_HOSTS); empty for members. */
    customHosts: z.array(z.string()),
    roles: z.array(z.object({ key: z.string(), label: z.string() })),
    networks: z.array(upstreamNetworkSchema),
    routes: z.array(appRouteSchema),
    gateways: z.array(gatewayAgentSchema),
    /** Where the gateways stand, as `GET …/sync` answers it. */
    sync: gatewaySyncSchema,
  })
  .openapi("AppRoutesOverview");

export const agentConfigSchema = z
  .object({ version: z.number().int(), body: z.string(), signature: z.string() })
  .openapi("GatewayAgentConfig");

export const agentVersionSchema = z.string().regex(/^[A-Za-z0-9._+-]{1,40}$/);

export const agentReportSchema = z
  .object({
    agentId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
    appliedVersion: z.number().int().positive().nullable(),
    error: z.string().max(500).nullable(),
    certificateNotAfter: z.iso.datetime().nullable(),
    /** Routes of the applied configuration this agent does not serve, and why. */
    routeErrors: z
      .array(
        z
          .object({
            routeId: z.uuid(),
            code: z.string().regex(/^[a-z_]{1,40}$/),
          })
          .strict(),
      )
      .max(500)
      .optional(),
    /** The Keyway release the agent runs (e.g. `v1.0.0`). */
    agentVersion: agentVersionSchema.optional(),
  })
  .strict()
  .openapi("GatewayAgentReport");

/** Attach an existing OIDC/SAML app to a route; the pair is listed as one entry. */
export const routeSsoLinkSchema = z
  .object({ applicationId: z.uuid() })
  .strict()
  .openapi("RouteSsoLink");

/** A deletion takes effect at once, like every route change. */
export const routeDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** The gateway configuration without it; null while the gateway is not configured. */
    gatewayVersion: z.number().int().nullable(),
    /** The configuration could not be compiled yet; retried within 30 s. */
    removalPending: z.boolean(),
    receipt: changeReceiptSchema.nullable(),
  })
  .openapi("RouteDeleted");

export const deleteAppRouteSchema = z
  .object({
    /** Also delete the linked sign-in app and its credentials. By default it stays, unlinked. */
    deleteSso: z.boolean().default(false),
  })
  .strict()
  .openapi("DeleteAppRoute");

/** A reachability check of an upstream, run by every online gateway agent. */
export const probeInputSchema = z
  .object({
    /** An IP literal, validated exactly like a route upstream. */
    host: z.string().trim().min(2).max(45),
    port: z.number().int().min(1).max(65535),
    scheme: z.enum(["http", "https"]),
    /** HTTPS upstream with a self-signed certificate. */
    insecure: z.boolean().optional(),
    path: z.string().max(256).regex(PROBE_PATH).default("/"),
    /** Also try an HTTP/1.1 WebSocket upgrade. */
    websocket: z.boolean().optional(),
  })
  .strict()
  .openapi("GatewayProbeInput");

export const probeAcceptedSchema = z.object({ id: z.uuid() }).openapi("GatewayProbeAccepted");

export const probeRateLimitedSchema = z
  .object({ error: z.literal("rate_limited"), retryAfter: z.number().int().positive() })
  .openapi("GatewayProbeRateLimited");

export const probeSchema = z
  .object({
    id: z.uuid(),
    /** `done` once every online gateway answered or the probe's 30 s deadline passed. */
    status: z.enum(["pending", "done", "expired"]),
    target: z.object({
      scheme: z.enum(["http", "https"]),
      host: z.string(),
      port: z.number().int(),
      insecure: z.boolean(),
      path: z.string(),
      websocket: z.boolean(),
    }),
    /** Fixed codes only; empty once expired (10 minutes). */
    results: z.array(
      z.object({
        gatewayId: z.string(),
        gatewayName: z.string(),
        tcp: z.enum(TCP_CODES),
        http: z.object({ status: z.number().int() }).nullable(),
        tls: z.enum(TLS_CODES).nullable(),
        websocket: z.enum(WEBSOCKET_CODES).nullable(),
        latencyMs: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("GatewayProbe");
