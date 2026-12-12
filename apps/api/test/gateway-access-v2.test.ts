import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  AccessIndex,
  parseAccessState,
  accessDigest,
  checkAccess,
  digestHex,
  TokenLimiter,
  type AccessState,
  type CheckRequest,
} from "../src/features/app-routes/gateway-access.ts";
import {
  applyDelta,
  applyToContent,
  changesIdentities,
  diffAccess,
  type AccessDelta,
} from "../src/features/app-routes/access-delta.ts";
import { PolicyTable } from "../src/features/app-routes/access-policy.ts";
import { previewAccess } from "../src/features/app-routes/access-preview.ts";
import { routeRoutingHash } from "../src/features/app-routes/gateway-routing.ts";
import type { GatewayConfig, GatewayRoute } from "../src/features/app-routes/gateway-config.ts";
import { identityClaims, sessionSid } from "../src/features/app-routes/gateway-identity.ts";
import {
  ReservedLimiter,
  reservedPath,
  safeReturn,
  type ReservedContext,
} from "../src/features/app-routes/reserved-paths.ts";
import { parseSnapshot } from "../src/features/app-routes/route-snapshot.ts";

const now = Date.parse("2026-12-03T00:00:00Z");
const routeId = randomUUID();
const userId = randomUUID();
const grantId = randomUUID();
const guestSub = `external:${"a".repeat(26)}`;
const host = "lab.apps.example.test";

function config(access: GatewayRoute["access"], rules: GatewayRoute["rules"] = []): GatewayConfig {
  return {
    format: 2,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.example.test",
    networks: ["10.20.0.0/16"],
    routes: [
      {
        id: routeId,
        host,
        ingress: "INTERNAL",
        enabled: true,
        access,
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 5000,
          insecure: false,
        },
        rules,
      },
    ],
  };
}

function state(overrides: Partial<AccessState> = {}): AccessState {
  return {
    format: 2,
    generation: 5,
    issuedAt: new Date(now).toISOString(),
    users: [{ id: userId, username: "ming", email: "ming@example.test", roles: ["member"] }],
    guests: [
      {
        id: grantId,
        route: routeId,
        sub: guestSub,
        email: "ext@example.test",
        name: "Ext",
        expiresAt: now + 3_600_000,
      },
    ],
    sessions: [
      {
        hash: digestHex("member-cookie"),
        route: routeId,
        kind: "member",
        principal: userId,
        expiresAt: now + 60_000,
      },
      {
        hash: digestHex("guest-cookie"),
        route: routeId,
        kind: "guest",
        principal: grantId,
        expiresAt: now + 60_000,
      },
    ],
    tokens: [],
    routes: [{ id: routeId, roles: ["member"] }],
    ...overrides,
  };
}

function check(gateway: GatewayConfig, index: AccessIndex, cookie: string | null, uri = "/") {
  const request: CheckRequest = {
    routeId,
    routingHash: routeRoutingHash(gateway.routes[0]!),
    method: "GET",
    proto: "https",
    host,
    uri,
    accept: "text/html",
    headers: (name) =>
      name === "cookie" && cookie
        ? `__Host-keyway_gw=${cookie}`
        : name === "x-auth-request-user"
          ? "forged"
          : undefined,
  };
  return checkAccess(new PolicyTable(gateway), index, new TokenLimiter(), request, {
    authOrigin: "https://auth.example.test",
    now,
    newState: () => "s".repeat(43),
  });
}

test("guests sign in only where externals may, and are told apart from members", () => {
  const index = new AccessIndex(state());
  const members = config({ mode: "SIGN_IN", members: true, externals: false });
  const both = config({ mode: "SIGN_IN", members: true, externals: true });
  assert.equal(check(members, index, "guest-cookie").status, 302, "externals off: sign in again");
  const guest = check(both, index, "guest-cookie");
  assert.equal(guest.status, 200);
  assert.equal(guest.headers["x-auth-request-user"], guestSub);
  assert.equal(guest.headers["x-auth-request-kind"], "external");
  assert.equal(guest.headers["x-auth-request-groups"], undefined, "guests never carry roles");
  assert.equal(guest.headers["x-auth-request-preferred-username"], undefined);
  const member = check(both, index, "member-cookie");
  assert.equal(member.headers["x-auth-request-user"], userId);
  assert.equal(member.headers["x-auth-request-kind"], "member");
  // A members-only path rule keeps guests out; an externals-only one keeps members out.
  const rule = (audience: "MEMBERS" | "EXTERNALS") =>
    config({ mode: "SIGN_IN", members: true, externals: true }, [
      { id: randomUUID(), prefix: "/staff", methods: [], requirement: "SIGN_IN", audience },
    ]);
  assert.equal(check(rule("MEMBERS"), index, "guest-cookie", "/staff").status, 302);
  assert.equal(check(rule("MEMBERS"), index, "member-cookie", "/staff").status, 200);
  assert.equal(check(rule("EXTERNALS"), index, "member-cookie", "/staff").status, 302);
  assert.equal(check(rule("EXTERNALS"), index, "guest-cookie", "/staff").status, 200);
  // The grant's own expiry ends the guest's access even while the session lasts.
  const expired = new AccessIndex(
    state({ guests: [{ ...state().guests[0]!, expiresAt: now - 1 }] }),
  );
  assert.equal(check(both, expired, "guest-cookie").status, 302);
});

test("members sign in only where the route lets them; other cookies sign in again", () => {
  const index = new AccessIndex(state());
  const members = config({ mode: "SIGN_IN", members: true });
  const member = check(members, index, "member-cookie");
  assert.equal(member.status, 200);
  assert.equal(member.headers["x-auth-request-user"], userId);
  assert.equal(member.headers["x-auth-request-kind"], "member");
  assert.equal(check(members, index, "unknown-cookie").status, 302);
  assert.equal(check(members, index, null).status, 302);
  // A path rule can open part of the app without a sign-in.
  const open = config({ mode: "SIGN_IN", members: true }, [
    { id: randomUUID(), prefix: "/open", methods: [], requirement: "PUBLIC" },
  ]);
  assert.equal(check(open, index, null, "/open/x").status, 200);
  assert.equal(check(open, index, null, "/closed").status, 302);
  // The session's own expiry ends access.
  const expired = new AccessIndex(
    state({ sessions: [{ ...state().sessions[0]!, expiresAt: now - 1 }] }),
  );
  assert.equal(check(members, expired, "member-cookie").status, 302);
});

test("免登入 passes identity only for someone admitted, and never a forged header", () => {
  const index = new AccessIndex(state());
  const open = config({ mode: "PUBLIC", members: true });
  assert.equal(check(open, index, null).headers["x-auth-request-user"], undefined);
  assert.equal(check(open, index, "member-cookie").headers["x-auth-request-user"], userId);
  // An unknown cookie is anonymous, but still let through.
  const unknown = check(open, index, "unknown-cookie");
  assert.equal(unknown.status, 200);
  assert.equal(unknown.headers["x-auth-request-user"], undefined);
  // A stale state passes nobody's identity, but the public route still serves.
  const stale = new AccessIndex(state({ issuedAt: new Date(now - 400_000).toISOString() }));
  const anonymous = check(open, stale, "member-cookie");
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.headers["x-auth-request-user"], undefined);
});

test("guest claims say external, carry the per-app sub and sid, and no roles", () => {
  const claims = identityClaims(
    {
      kind: "guest",
      guest: { sub: guestSub, email: "ext@example.test", name: "Ext" },
      sid: sessionSid("h"),
    },
    { issuer: "https://auth.example.test", audience: host, now, jti: "j" },
  );
  assert.equal(claims.kind, "external");
  assert.equal(claims.sub, guestSub);
  assert.equal(claims.email_verified, true);
  assert.equal(claims.roles, undefined);
  assert.equal(claims.preferred_username, undefined);
  assert.equal(claims.sid, sessionSid("h"));
  assert.match(claims.sid!, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(sessionSid("h"), sessionSid("i"));
});

test("member claims carry the user, roles and a per-session sid", () => {
  const claims = identityClaims(
    {
      kind: "session",
      user: { id: userId, username: "ming", email: "ming@example.test", roles: ["member"] },
      sid: sessionSid("h"),
    },
    { issuer: "https://auth.example.test", audience: host, now, jti: "j" },
  );
  assert.equal(claims.sub, userId);
  assert.equal(claims.preferred_username, "ming");
  assert.equal(claims.name, "ming", "the username when there is no display name");
  assert.deepEqual(claims.roles, ["member"]);
  assert.equal(claims.kind, "member");
  assert.equal(claims.sid, sessionSid("h"));
  assert.match(claims.sid!, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(sessionSid("h"), sessionSid("i"));
});

test("deltas reproduce the target exactly and apply only to the state they were made from", () => {
  const before = state();
  const { issuedAt: _a, ...beforeContent } = before;
  const extra = {
    hash: digestHex("new"),
    route: routeId,
    kind: "member" as const,
    principal: userId,
    expiresAt: now + 1,
  };
  const afterContent = {
    ...beforeContent,
    generation: 6,
    sessions: [...beforeContent.sessions, extra].sort((a, b) => (a.hash < b.hash ? -1 : 1)),
    users: [],
    guests: [],
  };
  const ops = diffAccess(beforeContent, afterContent);
  assert.equal(ops.ops.sessions.put.length, 1);
  assert.deepEqual(ops.ops.guests.del, [grantId]);
  assert.deepEqual(ops.ops.users.del, [userId]);
  const delta: AccessDelta = {
    format: 2,
    kind: "delta",
    from: 5,
    fromDigest: accessDigest(before),
    generation: 6,
    digest: accessDigest(afterContent),
    issuedAt: new Date(now + 1000).toISOString(),
    ...ops,
  };
  assert.equal(accessDigest(applyToContent(beforeContent, delta)), delta.digest);
  assert.equal(changesIdentities(delta), true);
  const index = new AccessIndex(before);
  assert.equal(applyDelta(index, { ...delta, from: 4 }), false, "another generation");
  assert.equal(applyDelta(index, { ...delta, fromDigest: "0".repeat(64) }), false, "another copy");
  assert.equal(index.generation, 5, "refused deltas leave the index as it was");
  assert.equal(applyDelta(index, delta), true);
  assert.equal(index.generation, 6);
  assert.equal(index.digest, delta.digest);
  assert.equal(index.issuedAt, now + 1000, "a delta renews the age");
  assert.ok(index.sessions.has(extra.hash));
  assert.equal(index.users.size, 0);
  assert.equal(index.guests.size, 0);
  // An empty delta (renewal) changes nothing but the age.
  const renewal = {
    ...delta,
    from: 6,
    fromDigest: delta.digest,
    issuedAt: new Date(now + 5000).toISOString(),
    ...diffAccess(afterContent, afterContent),
  };
  assert.equal(changesIdentities(renewal), false);
  assert.equal(applyDelta(index, renewal), true);
  assert.equal(index.issuedAt, now + 5000);
});

test("older format 2 states still read as members-only", () => {
  const legacy = {
    format: 2,
    generation: 3,
    issuedAt: new Date(now).toISOString(),
    sessions: [{ hash: digestHex("x"), user: userId, route: routeId, expiresAt: now }],
    users: [],
    tokens: [],
    routes: [],
  };
  const upgraded = parseAccessState(legacy);
  assert.equal(upgraded.format, 2);
  assert.deepEqual(upgraded.guests, []);
  assert.equal(upgraded.sessions[0]!.kind, "member");
  assert.equal(upgraded.sessions[0]!.principal, userId);
});

function reserved(
  path: string,
  overrides: Partial<ReservedContext> = {},
  access: GatewayRoute["access"] = { mode: "PUBLIC", members: true, externals: true },
) {
  const signedOut: string[] = [];
  const context: ReservedContext = {
    policy: new PolicyTable(config(access)),
    access: new AccessIndex(state()),
    method: "GET",
    proto: "https",
    host,
    url: new URL(path, `https://${host}`),
    headers: () => undefined,
    client: "203.0.113.5",
    now,
    authOrigin: "https://auth.example.test",
    newState: () => "s".repeat(43),
    limiter: new ReservedLimiter(2),
    tombstones: new Map(),
    signOut: (hash) => signedOut.push(hash),
    ...overrides,
  };
  return { result: reservedPath(context), signedOut, context };
}

test("/_keyway/login sends the browser to sign in and back, never to another site", () => {
  const login = reserved("/_keyway/login?return=/notes%3Fa%3D1").result!;
  assert.equal(login.status, 302);
  const target = new URL(login.headers.location!);
  assert.equal(target.pathname, "/api/v1/gateway/authorize");
  assert.equal(target.searchParams.get("optional"), "1");
  assert.equal(target.searchParams.get("returnTo"), `https://${host}/notes?a=1`);
  assert.match(
    login.headers["set-cookie"]!,
    /__Host-keyway_gw_state=s+; Path=\/; HttpOnly; SameSite=Lax/,
  );
  const silent = reserved("/_keyway/login?prompt=none").result!;
  assert.equal(new URL(silent.headers.location!).searchParams.get("prompt"), "none");
  for (const bad of ["//evil.test/x", "https://evil.test", "/\\evil", "/a\u0001b", ""])
    assert.equal(safeReturn(bad), "/", bad);
  assert.equal(safeReturn("/ok/path?x=1"), "/ok/path?x=1");
  const none = reserved("/_keyway/login", {}, { mode: "PUBLIC", members: false, externals: false });
  assert.equal(none.result!.status, 404, "an app nobody may sign in to has no login");
  const limiter = new ReservedLimiter(1);
  assert.equal(reserved("/_keyway/login", { limiter }).result!.status, 302);
  assert.equal(reserved("/_keyway/login", { limiter }).result!.status, 429);
  assert.equal(reserved("/_keyway/other").result, null);
});

test("/_keyway/me says who is signed in, and logout needs the app's own page", () => {
  const cookie = (value: string) => (name: string) =>
    name === "cookie" ? `__Host-keyway_gw=${value}` : undefined;
  const anonymous = JSON.parse(reserved("/_keyway/me").result!.body!);
  assert.deepEqual(anonymous, { signedIn: false, login: "/_keyway/login" });
  const member = JSON.parse(
    reserved("/_keyway/me", { headers: cookie("member-cookie") }).result!.body!,
  );
  assert.equal(member.kind, "member");
  assert.equal(member.sub, userId);
  const guest = JSON.parse(
    reserved("/_keyway/me", { headers: cookie("guest-cookie") }).result!.body!,
  );
  assert.equal(guest.kind, "external");
  assert.equal(guest.sub, guestSub);
  assert.equal(guest.roles, undefined);
  const me = reserved("/_keyway/me").result!;
  assert.equal(me.headers["cache-control"], "no-store");
  assert.equal(me.headers["access-control-allow-origin"], undefined);
  // Logout: a GET only asks; a cross-site POST is refused; a same-origin POST signs out.
  assert.equal(reserved("/_keyway/logout").result!.status, 200);
  const crossSite = reserved("/_keyway/logout", {
    method: "POST",
    headers: (name) => (name === "sec-fetch-site" ? "cross-site" : cookie("member-cookie")(name)),
  });
  assert.equal(crossSite.result!.status, 403);
  assert.deepEqual(crossSite.signedOut, []);
  const own = reserved("/_keyway/logout?return=/bye", {
    method: "POST",
    headers: (name) => (name === "sec-fetch-site" ? "same-origin" : cookie("member-cookie")(name)),
  });
  assert.equal(own.result!.status, 303);
  assert.equal(own.result!.headers.location, "/bye");
  assert.match(own.result!.headers["set-cookie"]!, /Max-Age=0/);
  assert.deepEqual(own.signedOut, [digestHex("member-cookie")]);
  // Without fetch metadata, the Origin must be the app's own.
  const byOrigin = reserved("/_keyway/logout", {
    method: "POST",
    headers: (name) => (name === "origin" ? `https://${host}` : undefined),
  });
  assert.equal(byOrigin.result!.status, 303);
});

test("access preview explains the decision in order", () => {
  const route = {
    enabled: true,
    access: { mode: "SIGN_IN" as const, members: true },
    rules: [
      {
        id: randomUUID(),
        prefix: "/public",
        methods: [],
        requirement: "PUBLIC" as const,
      },
      {
        id: randomUUID(),
        prefix: "/api",
        methods: [],
        requirement: "TOKEN" as const,
      },
    ],
  };
  const member = { kind: "member" as const, active: true, roles: ["member"] };
  assert.equal(previewAccess(route, ["member"], member, "/", "GET").outcome, "allowed");
  const missing = previewAccess(route, ["admin"], member, "/", "GET");
  assert.equal(missing.outcome, "denied");
  assert.ok(missing.reasons.includes("role_missing"));
  assert.equal(previewAccess(route, null, member, "/api/x", "GET").outcome, "token_required");
  const publicPath = previewAccess(route, null, { kind: "anonymous" }, "/public/x", "GET");
  assert.equal(publicPath.outcome, "allowed_anonymous");
  assert.equal(publicPath.rule?.prefix, "/public");
  assert.equal(
    previewAccess(route, null, { kind: "anonymous" }, "/", "GET").outcome,
    "sign_in_required",
  );
  assert.equal(
    previewAccess({ ...route, enabled: false }, null, member, "/", "GET").reasons[0],
    "route_disabled",
  );
  assert.equal(previewAccess(route, null, member, "/a/../b", "GET").reasons[0], "ambiguous_path");
});

test("revisions parse only as the current snapshot version", () => {
  const snapshot = {
    v: 1,
    name: "n",
    hostnameLabel: "n",
    ingress: "WAN",
    upstream: { scheme: "http", host: "10.0.0.1", port: 80, insecure: false },
    enabled: true,
    access: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: true } },
    accessRoles: ["member"],
    sourceAllowlist: [],
    listed: true,
    directoryRoles: [],
    category: "x",
    rules: [{ prefix: "/api", methods: [], mode: "TOKEN" }],
    tokenHeader: null,
  };
  assert.equal(parseSnapshot(snapshot)?.v, 1);
  assert.equal(parseSnapshot({ ...snapshot, access: "SSO_ROLES" }), null);
});
