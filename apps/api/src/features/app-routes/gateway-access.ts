import { createHash } from "node:crypto";
import { z } from "zod";
import {
  matchPath,
  requirementFor,
  type PathRequirement,
  type PolicyTable,
} from "./access-policy.ts";
import { externalsAdmitted, memberAdmitted, type PathAudience } from "./member-access.ts";
import {
  canonicalJson,
  IDENTITY_HEADERS,
  underSuffix,
  type GatewayRoute,
} from "./gateway-config.ts";
import { MAINTENANCE_PAGE } from "./maintenance-page.ts";
import {
  IDENTITY_HEADER,
  plainGuestHeaders,
  plainIdentityHeaders,
  sessionSid,
  type IdentitySigner,
  type IdentitySubject,
} from "./gateway-identity.ts";

/**
 * Who may use the routed apps, as the gateway agent holds it in memory. Keyway builds and signs
 * it whenever something it depends on changes; the agent answers every request from it, so a
 * request never reaches Keyway or the database. Pure functions only, shared by both sides.
 */

const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const userSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    email: z.string(),
    roles: z.array(z.string()),
    // The display name, for the signed identity.
    name: z.string().max(200).optional(),
    picture: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .optional(),
  })
  .strict();
export const tokenSchema = z
  .object({
    id: z.uuid(),
    hash,
    owner: z.uuid().nullable(),
    routes: z.array(z.uuid()),
    rateLimit: z.number().int().positive().nullable(),
    expiresAt: z.number().int().nullable(),
  })
  .strict();
export const routeRolesSchema = z
  .object({ id: z.uuid(), roles: z.array(z.string()).nullable() })
  .strict();
export const identityKeySchema = z
  .object({ kid: z.string().regex(/^[A-Za-z0-9_-]{43}$/), sealed: z.string().max(1024) })
  .strict();

/** An external person admitted to one app (one grant): what the app is told about them. */
export const guestSchema = z
  .object({
    /** The grant. */
    id: z.uuid(),
    route: z.uuid(),
    /** The per-app subject, `external:` + 26 base32 characters. */
    sub: z.string().regex(/^external:[a-z2-7]{26}$/),
    email: z.string().max(254),
    name: z.string().max(80).optional(),
    /** The grant's own expiry; null never expires. */
    expiresAt: z.number().int().nullable(),
  })
  .strict();
export const sessionSchema = z
  .object({
    hash,
    route: z.uuid(),
    /** `member`: `principal` is a user id; `guest`: a guest (grant) id. */
    kind: z.enum(["member", "guest"]),
    principal: z.uuid(),
    expiresAt: z.number().int(),
  })
  .strict();

/** Older format 2 snapshots stored before guest support. */
const legacyAccessStateSchema = z
  .object({
    format: z.literal(2),
    generation: z.number().int().nonnegative(),
    issuedAt: z.iso.datetime(),
    sessions: z.array(
      z.object({ hash, user: z.uuid(), route: z.uuid(), expiresAt: z.number().int() }).strict(),
    ),
    users: z.array(userSchema),
    tokens: z.array(tokenSchema),
    routes: z.array(routeRolesSchema),
    identityKey: identityKeySchema.optional(),
  })
  .strict();

export const accessStateSchema = z
  .object({
    format: z.literal(2),
    generation: z.number().int().nonnegative(),
    issuedAt: z.iso.datetime(),
    users: z.array(userSchema),
    guests: z.array(guestSchema),
    sessions: z.array(sessionSchema),
    tokens: z.array(tokenSchema),
    /** Roles allowed on each route; null lets any active account in. */
    routes: z.array(routeRolesSchema),
    /** The identity signing key, sealed for this agent (see gateway-identity.ts). */
    identityKey: identityKeySchema.optional(),
  })
  .strict();
export type AccessState = z.infer<typeof accessStateSchema>;
export type AccessUser = AccessState["users"][number];
export type AccessGuest = AccessState["guests"][number];
export type AccessSession = AccessState["sessions"][number];
export type AccessToken = AccessState["tokens"][number];
export const ACCESS_STATE_MAX_AGE_MS = 300_000;

/** Read the current state or a signed snapshot from before guest support. */
export function parseAccessState(raw: unknown): AccessState {
  const format = raw && typeof raw === "object" ? (raw as { format?: unknown }).format : undefined;
  if (format !== 2 || (raw && typeof raw === "object" && "guests" in raw))
    return accessStateSchema.parse(raw);
  const legacy = legacyAccessStateSchema.parse(raw);
  return {
    format: 2,
    generation: legacy.generation,
    issuedAt: legacy.issuedAt,
    users: legacy.users,
    guests: [],
    sessions: legacy.sessions.map((row) => ({
      hash: row.hash,
      route: row.route,
      kind: "member",
      principal: row.user,
      expiresAt: row.expiresAt,
    })),
    tokens: legacy.tokens,
    routes: legacy.routes,
    ...(legacy.identityKey && { identityKey: legacy.identityKey }),
  };
}

export const digestHex = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * What identifies a snapshot's content: the canonical body without `issuedAt`. Every Keyway
 * replica builds the same content for a generation, so equal digests mean equal state.
 */
export function accessDigest(state: { issuedAt?: unknown } & Record<string, unknown>): string {
  const { issuedAt: _issuedAt, ...content } = state;
  return digestHex(canonicalJson(content));
}

/** Access tokens carry this prefix, so a Bearer value meant for the app itself is left alone. */
export const TOKEN_PREFIX = "kwy_";

export function cookieNames(secure: boolean) {
  return secure
    ? { session: "__Host-keyway_gw", state: "__Host-keyway_gw_state" }
    : { session: "keyway_gw_dev", state: "keyway_gw_state_dev" };
}
/** Gateway cookies that an app must never receive. */
const GATEWAY_COOKIES = new Set([
  "__Host-keyway_gw",
  "__Host-keyway_gw_state",
  "keyway_gw_dev",
  "keyway_gw_state_dev",
]);

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
/** The Cookie header without gateway cookies; the app's own cookies pass unchanged. */
export function appCookies(header: string | undefined): string | undefined {
  const kept = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !GATEWAY_COOKIES.has(part.slice(0, part.indexOf("=")).trim()));
  return kept.length ? kept.join("; ") : undefined;
}

/** A signed-in browser on one app, resolved to who it is. */
export type SessionPrincipal =
  | { kind: "member"; session: AccessSession; user: AccessUser }
  | { kind: "guest"; session: AccessSession; guest: AccessGuest };

/**
 * Indexed for lookups. Built from a signed snapshot; signed deltas then change it in place
 * (synchronously, so a request never sees half a delta).
 */
export class AccessIndex {
  generation: number;
  issuedAt: number;
  /** Of the signed content; sessions added here afterwards do not change it. */
  digest: string;
  readonly sessions: Map<string, AccessSession>;
  readonly users: Map<string, AccessUser>;
  readonly guests: Map<string, AccessGuest>;
  readonly tokens: Map<string, AccessToken>;
  readonly routes: Map<string, string[] | null>;
  identityKey: AccessState["identityKey"];
  constructor(state: AccessState, digest = accessDigest(state)) {
    this.generation = state.generation;
    this.issuedAt = Date.parse(state.issuedAt);
    this.digest = digest;
    this.sessions = new Map(state.sessions.map((row) => [row.hash, row]));
    this.users = new Map(state.users.map((row) => [row.id, row]));
    this.guests = new Map(state.guests.map((row) => [row.id, row]));
    this.tokens = new Map(state.tokens.map((row) => [row.hash, row]));
    this.routes = new Map(state.routes.map((row) => [row.id, row.roles]));
    this.identityKey = state.identityKey;
  }
  fresh(now: number): boolean {
    const age = now - this.issuedAt;
    return age >= 0 && age < ACCESS_STATE_MAX_AGE_MS;
  }
  /** A session created by the agent's own sign-in, usable before the next state arrives. */
  addSession(row: AccessSession, principal: AccessUser | AccessGuest) {
    this.sessions.set(row.hash, row);
    if (row.kind === "member") this.users.set(principal.id, principal as AccessUser);
    else this.guests.set(principal.id, principal as AccessGuest);
  }
  /**
   * Whether this user's sign-in counts on the route for this audience. The state carries only
   * active accounts, and each route's member roles (null for any account); whether members may
   * sign in at all is in the signed configuration.
   */
  admits(
    route: Pick<GatewayRoute, "id" | "access">,
    user: AccessUser | undefined,
    audience: PathAudience = "ANY",
  ): boolean {
    const roles = this.routes.get(route.id);
    if (!user || roles === undefined) return false;
    return memberAdmitted(
      { enabled: route.access.members, roles },
      { active: true, roles: user.roles },
      audience,
    );
  }
  /** Who the session cookie value belongs to on this route, if it is current. */
  principal(cookieValue: string | undefined, routeId: string, now: number) {
    if (!cookieValue) return undefined;
    const session = this.sessions.get(digestHex(cookieValue));
    if (!session || session.route !== routeId || session.expiresAt <= now) return undefined;
    if (session.kind === "member") {
      const user = this.users.get(session.principal);
      return user ? ({ kind: "member", session, user } as const) : undefined;
    }
    const guest = this.guests.get(session.principal);
    if (!guest || guest.route !== routeId || (guest.expiresAt !== null && guest.expiresAt <= now))
      return undefined;
    return { kind: "guest", session, guest } as const;
  }
}

/** Whether this principal may sign in for this requirement on this route. */
export function admits(
  index: AccessIndex,
  route: GatewayRoute,
  need: PathRequirement,
  principal: SessionPrincipal,
): boolean {
  if (principal.kind === "member")
    return index.admits(route, principal.user, need.audience ?? "ANY");
  return (
    externalsAdmitted(route.access.externals ?? false, need.audience ?? "ANY") &&
    principal.guest.route === route.id
  );
}

/** Requests per minute per token, counted in memory. */
export class TokenLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  /** Seconds to wait, or 0 when the request may go ahead. */
  take(id: string, limit: number | null, now: number): number {
    if (limit === null) return 0;
    const window = this.windows.get(id);
    if (!window || now - window.start >= 60_000) {
      this.windows.set(id, { start: now, count: 1 });
      return 0;
    }
    if (window.count >= limit) return Math.ceil((window.start + 60_000 - now) / 1000);
    window.count += 1;
    return 0;
  }
}

export type CheckRequest = {
  routeId: string;
  /** The routing hash Traefik's router for this route was rendered with (`r=`). */
  routingHash: string | null;
  method: string;
  proto: string;
  host: string;
  uri: string;
  accept: string;
  headers: (name: string) => string | undefined;
};
export type CheckResult = {
  status: number;
  headers: Record<string, string>;
  body?: string;
  /** A token that was used, for the usage report. */
  tokenId?: string;
};

const json = (status: number, error: string, headers: Record<string, string> = {}) => ({
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  body: JSON.stringify({ error }),
});

/**
 * The access decision for one request. On success the returned headers replace the request's
 * Cookie, Authorization, custom token header and identity headers (Traefik's
 * authResponseHeaders), so the app receives its own cookies and the gateway's identity only.
 */
export function checkAccess(
  policy: PolicyTable | null,
  index: AccessIndex | null,
  limiter: TokenLimiter,
  request: CheckRequest,
  options: {
    authOrigin: string;
    now: number;
    newState: () => string;
    /** Signs `X-Keyway-Identity`; without one only the plain headers are passed. */
    identity?: IdentitySigner | null;
    adminSuffix?: string | undefined;
  },
): CheckResult {
  if (!policy) return json(503, "gateway_starting", { "retry-after": "5" });
  const entry = policy.routes.get(request.routeId);
  if (!entry || entry.route.host !== request.host) return json(404, "route_not_found");
  const { route, matcher } = entry;
  // Routed by a router made for other routing than this policy (Traefik's file is catching up,
  // or could not be written): its upstream or allowlist may not be the one this policy is for.
  if (request.routingHash !== entry.routingHash)
    return json(503, "route_updating", { "retry-after": "1" });
  // Signed by Keyway, but this agent cannot serve it (for example WAN is off here).
  if (policy.quarantined.has(route.id))
    return json(503, "route_unavailable_here", { "retry-after": "30" });
  if (!route.enabled)
    return {
      status: 503,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "300",
      },
      body: MAINTENANCE_PAGE,
    };
  const path = matchPath(request.uri);
  if (path === null) return json(400, "ambiguous_path");
  const need = requirementFor(matcher, path, request.method);
  const mode = need.requirement;
  // Rules that must all hold at once and admit no credential together.
  if (mode === "DENY") return json(403, "forbidden");

  const cookieHeader = request.headers("cookie");
  const authorization = request.headers("authorization");
  const passed: Record<string, string> = {};
  const cookies = appCookies(cookieHeader);
  if (cookies) passed.cookie = cookies;
  /** Headers for an allowed request: none of a visitor's own identity headers survive. */
  const identity = (credential?: string, subject?: IdentitySubject) => {
    const headers = { ...passed };
    if (subject?.kind === "guest") Object.assign(headers, plainGuestHeaders(subject.guest));
    else {
      const user = subject?.kind === "session" ? subject.user : subject?.owner;
      if (user) Object.assign(headers, plainIdentityHeaders(user));
    }
    if (subject?.kind === "token") headers["x-keyway-token-id"] = subject.tokenId;
    if (credential && subject && options.identity)
      headers[IDENTITY_HEADER] = options.identity.assertion(
        credential,
        route.host,
        subject,
        options.now,
      );
    return headers;
  };
  const names = cookieNames(request.proto === "https");
  // The browser's session, when the access state is current enough to trust.
  const fresh = index?.fresh(options.now) ?? false;
  const principal =
    index && fresh
      ? index.principal(readCookie(cookieHeader, names.session), route.id, options.now)
      : undefined;
  const admitted = principal && index && admits(index, route, need, principal);
  if (options.adminSuffix && underSuffix(route.host, options.adminSuffix)) {
    // Require a current administrator session in addition to the app's own membership rules.
    // No path override, token or unauthenticated fallback may grant access.
    if (mode !== "SIGN_IN" || request.proto !== "https") return json(403, "forbidden");
    if (
      principal &&
      (!admitted || principal.kind !== "member" || !principal.user.roles.includes("admin"))
    )
      return json(403, "forbidden");
  }
  const sessionHeaders = () => {
    const sid = sessionSid(principal!.session.hash);
    return identity(
      `s:${principal!.session.hash}`,
      principal!.kind === "member"
        ? { kind: "session", user: principal!.user, sid }
        : { kind: "guest", guest: principal!.guest, sid },
    );
  };
  if (mode === "PUBLIC") {
    if (authorization && !authorization.startsWith(`Bearer ${TOKEN_PREFIX}`))
      passed.authorization = authorization;
    // 免登入: anyone passes; someone already signed in for this app arrives with identity.
    return { status: 200, headers: admitted ? sessionHeaders() : identity() };
  }
  if (!index) return json(503, "gateway_starting", { "retry-after": "5" });
  if (!fresh) return json(503, "access_state_stale", { "retry-after": "5" });

  // Access tokens: only where the rule accepts them, and only values that look like ours.
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined;
  const presented = route.tokenHeader ? request.headers(route.tokenHeader.toLowerCase()) : bearer;
  const token = presented?.startsWith(TOKEN_PREFIX) ? presented : undefined;
  if (authorization && !(token && !route.tokenHeader)) passed.authorization = authorization;
  if (token && (mode === "TOKEN" || mode === "SIGN_IN_OR_TOKEN")) {
    const record = index.tokens.get(digestHex(token));
    const owner = record?.owner ? index.users.get(record.owner) : undefined;
    const valid =
      record &&
      (record.expiresAt === null || record.expiresAt > options.now) &&
      record.routes.includes(route.id) &&
      // A personal token acts as its owner: only while the owner may still open the app.
      (record.owner === null || index.admits(route, owner));
    if (!valid)
      return json(401, "invalid_token", { "www-authenticate": 'Bearer error="invalid_token"' });
    const wait = limiter.take(record.id, record.rateLimit, options.now);
    if (wait) return json(429, "rate_limited", { "retry-after": String(wait) });
    return {
      status: 200,
      headers: identity(`t:${record.id}`, { kind: "token", tokenId: record.id, owner }),
      tokenId: record.id,
    };
  }
  if (mode === "TOKEN")
    return json(401, "token_required", { "www-authenticate": 'Bearer realm="keyway"' });

  // Browser sign-in.
  if (admitted) return { status: 200, headers: sessionHeaders() };
  const page =
    request.method === "GET" &&
    request.accept.includes("text/html") &&
    request.uri.startsWith("/") &&
    !request.uri.startsWith("//");
  if (!page) return json(principal ? 403 : 401, principal ? "forbidden" : "unauthorized");
  // Keyway decides again with current data: it signs in, refreshes this cookie or says no.
  const state = options.newState();
  return signInRedirect(route.id, `${request.proto}://${route.host}${request.uri}`, {
    authOrigin: options.authOrigin,
    secure: request.proto === "https",
    state,
  });
}

/**
 * Sends the browser to Keyway's authorize endpoint with a new state cookie (it binds the code
 * that comes back to this browser). `optional`: the visitor may come back without signing in;
 * `silent` (`prompt=none`): never shows a page, comes back signed in or with `keyway_login=none`.
 */
export function signInRedirect(
  routeId: string,
  returnTo: string,
  options: {
    authOrigin: string;
    secure: boolean;
    state: string;
    optional?: boolean;
    silent?: boolean;
  },
): CheckResult {
  const names = cookieNames(options.secure);
  const authorize = new URL("/api/v1/gateway/authorize", options.authOrigin);
  authorize.searchParams.set("route", routeId);
  authorize.searchParams.set("returnTo", returnTo);
  authorize.searchParams.set("state", options.state);
  if (options.optional) authorize.searchParams.set("optional", "1");
  if (options.silent) authorize.searchParams.set("prompt", "none");
  const secure = options.secure ? "; Secure" : "";
  return {
    status: 302,
    headers: {
      location: authorize.href,
      "cache-control": "no-store",
      "set-cookie": `${names.state}=${options.state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
    },
  };
}

export { IDENTITY_HEADERS };
