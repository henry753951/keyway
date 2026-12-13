import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  AccessIndex,
  checkAccess,
  digestHex,
  TokenLimiter,
  type AccessState,
  type CheckRequest,
} from "../src/features/app-routes/gateway-access.ts";
import { PolicyTable } from "../src/features/app-routes/access-policy.ts";
import { routeRoutingHash } from "../src/features/app-routes/gateway-routing.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";

/** The route's upstream. */
const addressOf = (route: { upstream: GatewayRoute["upstream"] }) => route.upstream;

test("memory access enforces roles, expiry, revocation, limits and credential isolation", () => {
  const routeId = randomUUID(),
    userId = randomUUID(),
    ruleId = randomUUID(),
    tokenId = randomUUID();
  const token = `kwy_${"a".repeat(43)}`,
    now = Date.now();
  const config: GatewayConfig = {
    format: 2,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.example.test",
    networks: ["10.20.0.0/16"],
    routes: [
      {
        id: routeId,
        host: "lab.apps.example.test",
        ingress: "INTERNAL",
        enabled: true,
        access: { mode: "SIGN_IN", members: true },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 5000,
          insecure: false,
        },
        rules: [
          {
            id: ruleId,
            prefix: "/api",
            methods: [],
            requirement: "SIGN_IN_OR_TOKEN",
          },
        ],
      },
    ],
  };
  const state: AccessState = {
    format: 2,
    generation: 1,
    issuedAt: config.issuedAt,
    guests: [],
    users: [{ id: userId, username: "member", email: "member@example.test", roles: ["member"] }],
    sessions: [
      {
        hash: digestHex("session"),
        route: routeId,
        kind: "member",
        principal: userId,
        expiresAt: now + 60_000,
      },
    ],
    routes: [{ id: routeId, roles: ["member"] }],
    tokens: [
      {
        id: tokenId,
        hash: digestHex(token),
        owner: userId,
        routes: [routeId],
        rateLimit: 1,
        expiresAt: now + 60_000,
      },
    ],
  };
  const index = new AccessIndex(state),
    limiter = new TokenLimiter();
  let headers: Record<string, string> = {
    cookie: "__Host-keyway_gw=session; app=keep",
    "x-auth-request-user": "forged",
  };
  const request: CheckRequest = {
    routeId,
    routingHash: routeRoutingHash(config.routes[0]!),
    method: "GET",
    proto: "https",
    host: "lab.apps.example.test",
    uri: "/",
    accept: "application/json",
    headers: (name) => headers[name],
  };
  const options = {
    authOrigin: "https://auth.example.test",
    now,
    newState: () => "s".repeat(43),
  };
  const policy = () => new PolicyTable(config);
  const check = () => checkAccess(policy(), index, limiter, request, options);
  assert.equal(checkAccess(policy(), null, limiter, request, options).status, 503);
  assert.equal(checkAccess(null, index, limiter, request, options).status, 503);
  assert.equal(check().status, 200);
  assert.equal(check().headers.cookie, "app=keep");
  assert.equal(check().headers["x-auth-request-user"], userId);
  // The same app rules are necessary but no longer sufficient on a pinned admin zone.
  const adminCheck = () =>
    checkAccess(policy(), index, limiter, request, { ...options, adminSuffix: config.suffix });
  assert.equal(adminCheck().status, 403);
  index.users.set(userId, { ...state.users[0]!, roles: ["admin"] });
  assert.equal(adminCheck().status, 403, "admin also needs this app's role");
  index.users.set(userId, { ...state.users[0]!, roles: ["member", "admin"] });
  assert.equal(adminCheck().status, 200);
  request.uri = "/api";
  assert.equal(adminCheck().status, 403, "a token-capable override fails closed");
  request.uri = "/";
  delete headers.cookie;
  assert.equal(adminCheck().status, 401);
  headers.cookie = "__Host-keyway_gw=session; app=keep";
  index.users.set(userId, state.users[0]!);
  assert.equal(adminCheck().status, 403, "revocation affects an existing session");
  assert.equal(check().status, 200, "ordinary deployments remain unchanged");
  index.users.delete(userId);
  assert.equal(check().status, 401);
  index.users.set(userId, { ...state.users[0]!, roles: [] });
  assert.equal(check().status, 403);
  index.users.set(userId, state.users[0]!);
  options.now = now + 60_001;
  assert.equal(check().status, 401);
  options.now = now;
  request.uri = "/api/items";
  headers = { authorization: `Bearer ${token}` };
  options.now = now + 60_001;
  assert.equal(check().status, 401, "token expiry still applies before the cache deadline");
  options.now = now;
  assert.equal(check().status, 200);
  assert.equal(check().status, 429);
  index.tokens.delete(digestHex(token));
  assert.equal(check().status, 401);
  config.routes[0]!.access.mode = "PUBLIC";
  request.uri = "/";
  headers.cookie = "__Host-keyway_gw=session; app=keep";
  assert.equal(check().status, 200);
  assert.equal(check().headers.authorization, undefined);
  assert.equal(check().headers.cookie, "app=keep");
  // 免登入: someone signed in for this app arrives with identity; forged headers never pass.
  assert.equal(check().headers["x-auth-request-user"], userId);
  headers.cookie = "app=keep";
  assert.equal(check().headers["x-auth-request-user"], undefined);
  headers.cookie = "__Host-keyway_gw=session; app=keep";
  for (const uri of [
    "/public/../admin",
    "/public%2fadmin",
    "/%252e%252e/admin",
    "/public//admin",
    "/public\\admin",
  ]) {
    request.uri = uri;
    assert.equal(check().status, 400, uri);
  }
  // Switched off: the maintenance page, before anything else is looked at.
  config.routes[0]!.enabled = false;
  const off = check();
  assert.equal(off.status, 503);
  assert.match(off.headers["content-type"]!, /text\/html/);
  assert.match(off.body!, /暫停中/);
  config.routes[0]!.enabled = true;
  // Quarantined here (signed, but this agent cannot serve it).
  const quarantined = checkAccess(
    new PolicyTable(config, new Map([[routeId, "wan_disabled"]])),
    index,
    limiter,
    request,
    options,
  );
  assert.equal(quarantined.status, 503);
  assert.equal(JSON.parse(quarantined.body!).error, "route_unavailable_here");
  // Another host for the same route id is not this route.
  // A router rendered for other routing (Traefik's file not caught up): refused, whatever the
  // policy would say.
  request.uri = "/";
  request.routingHash = "0".repeat(32);
  const stale = check();
  assert.equal(stale.status, 503);
  assert.equal(JSON.parse(stale.body!).error, "route_updating");
  request.routingHash = null;
  assert.equal(check().status, 503, "a router without a hash is not trusted either");
  request.routingHash = routeRoutingHash(config.routes[0]!);
  config.routes[0]!.access.mode = "PUBLIC";
  addressOf(config.routes[0]!).port = 5001;
  assert.equal(check().status, 503, "becoming public with a new upstream waits for Traefik");
  request.routingHash = routeRoutingHash(config.routes[0]!);
  assert.equal(check().status, 200);
  request.host = "other.apps.example.test";
  assert.equal(check().status, 404);
});

test("members are admitted only where the route and the rule let members sign in", () => {
  const routeId = randomUUID(),
    userId = randomUUID(),
    now = Date.now();
  const config: GatewayConfig = {
    format: 2,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.example.test",
    networks: ["10.20.0.0/16"],
    routes: [
      {
        id: routeId,
        host: "lab.apps.example.test",
        ingress: "INTERNAL",
        enabled: true,
        access: { mode: "SIGN_IN", members: true },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 5000,
          insecure: false,
        },
        rules: [
          {
            id: randomUUID(),
            prefix: "/open",
            methods: [],
            requirement: "PUBLIC",
          },
        ],
      },
    ],
  };
  const index = new AccessIndex({
    format: 2,
    generation: 1,
    issuedAt: config.issuedAt,
    guests: [],
    users: [{ id: userId, username: "member", email: "member@example.test", roles: [] }],
    sessions: [
      {
        hash: digestHex("s"),
        route: routeId,
        kind: "member",
        principal: userId,
        expiresAt: now + 60_000,
      },
    ],
    routes: [{ id: routeId, roles: null }],
    tokens: [],
  });
  const at = (uri: string) =>
    checkAccess(
      new PolicyTable(config),
      index,
      new TokenLimiter(),
      {
        routeId,
        routingHash: routeRoutingHash(config.routes[0]!),
        method: "GET",
        proto: "https",
        host: "lab.apps.example.test",
        uri,
        accept: "application/json",
        headers: (name) => (name === "cookie" ? "__Host-keyway_gw=s" : undefined),
      },
      { authOrigin: "https://auth.example.test", now, newState: () => "s".repeat(43) },
    ).status;
  assert.equal(at("/"), 200);
  assert.equal(at("/open/list"), 200);
  config.routes[0]!.access.members = false;
  assert.equal(at("/"), 403, "members switched off for the route");
  assert.equal(at("/open/list"), 200, "a public rule needs no sign-in");
});

test("protected checks fail closed at 300 seconds; public routes and rules still strip credentials and serve", () => {
  const now = Date.now(),
    routeId = randomUUID(),
    ruleId = randomUUID(),
    tokenId = randomUUID();
  const token = `kwy_${"b".repeat(43)}`;
  const config: GatewayConfig = {
    format: 2,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.example.test",
    networks: ["10.20.0.0/16"],
    routes: [
      {
        id: routeId,
        host: "lab.apps.example.test",
        ingress: "INTERNAL",
        enabled: true,
        access: { mode: "SIGN_IN", members: true },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 5000,
          insecure: false,
        },
        rules: [{ id: ruleId, prefix: "/api", methods: [], requirement: "TOKEN" }],
      },
    ],
  };
  const state: AccessState = {
    format: 2,
    generation: 1,
    issuedAt: config.issuedAt,
    guests: [],
    users: [],
    sessions: [],
    routes: [{ id: routeId, roles: null }],
    tokens: [
      {
        id: tokenId,
        hash: digestHex(token),
        owner: null,
        routes: [routeId],
        rateLimit: null,
        expiresAt: null,
      },
    ],
  };
  const index = new AccessIndex(state),
    limiter = new TokenLimiter();
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    cookie: "__Host-keyway_gw=private; app=keep",
    "x-auth-request-user": "forged",
  };
  const request: CheckRequest = {
    routeId,
    routingHash: routeRoutingHash(config.routes[0]!),
    method: "GET",
    proto: "https",
    host: config.routes[0]!.host,
    uri: "/api",
    accept: "application/json",
    headers: (name) => headers[name],
  };
  const options = {
    authOrigin: "https://auth.example.test",
    now: now + 299_999,
    newState: () => "state",
  };
  const policy = () => new PolicyTable(config);
  assert.equal(
    checkAccess(policy(), index, limiter, request, options).status,
    200,
    "non-expiring token before limit",
  );
  options.now = now + 300_000;
  for (const requirement of ["TOKEN", "SIGN_IN_OR_TOKEN", "SIGN_IN"] as const) {
    config.routes[0]!.rules[0]!.requirement = requirement;
    const result = checkAccess(policy(), index, limiter, request, options);
    assert.equal(result.status, 503, requirement);
    assert.equal(JSON.parse(result.body!).error, "access_state_stale");
  }
  request.uri = "/";
  assert.equal(checkAccess(policy(), index, limiter, request, options).status, 503);
  config.routes[0]!.access.mode = "PUBLIC";
  for (const cached of [index, null]) {
    const result = checkAccess(policy(), cached, limiter, request, options);
    assert.equal(result.status, 200);
    assert.equal(result.headers.cookie, "app=keep");
    assert.equal(result.headers.authorization, undefined);
    assert.equal(result.headers["x-auth-request-user"], undefined);
  }
  config.routes[0]!.access.mode = "SIGN_IN";
  config.routes[0]!.rules[0]!.requirement = "PUBLIC";
  request.uri = "/api";
  assert.equal(
    checkAccess(policy(), null, limiter, request, options).status,
    200,
    "public path rule without auth state",
  );
  assert.equal(index.fresh(now - 1), false, "future timestamps fail closed");
});
