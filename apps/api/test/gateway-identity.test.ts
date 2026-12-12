import assert from "node:assert/strict";
import { gatewayEnv } from "./gateway-env.ts";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import {
  AccessIndex,
  checkAccess,
  digestHex,
  TokenLimiter,
  type AccessState,
  type CheckRequest,
} from "../src/features/app-routes/gateway-access.ts";
import { acceptAccess, identitySigner } from "../src/features/app-routes/agent-access-state.ts";
import {
  canonicalJson,
  IDENTITY_HEADERS,
  signConfig,
  type GatewayConfig,
} from "../src/features/app-routes/gateway-config.ts";
import {
  generateIdentityKey,
  IdentitySigner,
  jwkThumbprint,
  sealFingerprint,
  sealIdentityKey,
  unsealIdentityKey,
  type IdentityJwk,
} from "../src/features/app-routes/gateway-identity.ts";
import { PolicyTable } from "../src/features/app-routes/access-policy.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { registerGateway } from "../src/features/gateway/gateway.ts";
import {
  activeIdentityKey,
  forgetIdentityKey,
  IDENTITY_KEY_GRACE_MS,
  IDENTITY_KEY_LEAD_MS,
  IDENTITY_KEY_ROTATE_MS,
  publishedIdentityKeys,
  rotateIdentityKey,
} from "../src/features/gateway/identity-keys.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

const agentToken = "test-only-agent-token".padEnd(40, "x");
const issuer = "https://auth.example.test";
const host = "example.apps.example.test";

function fixture(now = Date.now()) {
  const routeId = randomUUID(),
    publicRouteId = randomUUID(),
    userId = randomUUID(),
    personalId = randomUUID(),
    serviceId = randomUUID();
  const personal = `kwy_${"p".repeat(43)}`,
    service = `kwy_${"s".repeat(43)}`;
  const key = generateIdentityKey();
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
        host,
        ingress: "INTERNAL",
        enabled: true,
        access: { mode: "SIGN_IN", members: true },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 8080,
          insecure: false,
        },
        rules: [
          {
            id: randomUUID(),
            prefix: "/api",
            methods: [],
            requirement: "SIGN_IN_OR_TOKEN",
          },
        ],
      },
      {
        id: publicRouteId,
        host: "pub.apps.example.test",
        ingress: "INTERNAL",
        enabled: true,
        access: { mode: "PUBLIC", members: true },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          scheme: "http",
          host: "10.20.0.46",
          port: 8081,
          insecure: false,
        },
        rules: [],
      },
    ],
  };
  const state: AccessState = {
    format: 2,
    generation: 4,
    issuedAt: config.issuedAt,
    guests: [],
    users: [
      {
        id: userId,
        username: "member",
        email: "member@example.test",
        roles: ["member", "website:admin"],
        name: "許 同學",
      },
    ],
    sessions: [
      {
        hash: digestHex("session"),
        route: routeId,
        kind: "member",
        principal: userId,
        expiresAt: now + 6e5,
      },
    ],
    routes: [
      { id: routeId, roles: null },
      { id: publicRouteId, roles: null },
    ],
    tokens: [
      {
        id: personalId,
        hash: digestHex(personal),
        owner: userId,
        routes: [routeId],
        rateLimit: null,
        expiresAt: null,
      },
      {
        id: serviceId,
        hash: digestHex(service),
        owner: null,
        routes: [routeId],
        rateLimit: null,
        expiresAt: null,
      },
    ],
    identityKey: {
      kid: key.publicJwk.kid,
      sealed: sealIdentityKey(key.privateDer, key.publicJwk.kid, agentToken),
    },
  };
  return { config, state, key, routeId, publicRouteId, userId, personal, service, serviceId };
}

function requester(f: ReturnType<typeof fixture>, signer: IdentitySigner | null, now: number) {
  const index = new AccessIndex(f.state);
  const limiter = new TokenLimiter();
  const policy = new PolicyTable(f.config);
  return (headers: Record<string, string>, route = f.routeId) => {
    const request: CheckRequest = {
      routeId: route,
      routingHash: policy.routes.get(route)!.routingHash,
      method: "GET",
      proto: "https",
      host: route === f.routeId ? host : "pub.apps.example.test",
      uri: "/api/data",
      accept: "application/json",
      headers: (name) => headers[name],
    };
    return checkAccess(policy, index, limiter, request, {
      authOrigin: issuer,
      now,
      newState: () => "s".repeat(43),
      identity: signer,
    });
  };
}

test("a signed guest identity is scoped to one app and carries no member privileges", async () => {
  const now = Date.now();
  const f = fixture(now);
  const grant = {
    id: randomUUID(),
    route: f.routeId,
    sub: "external:" + "a".repeat(26),
    email: "guest@example.test",
    expiresAt: null,
  };
  f.config.routes[0]!.access.externals = true;
  f.state.guests.push(grant);
  f.state.sessions.push({
    kind: "guest",
    principal: grant.id,
    route: f.routeId,
    hash: digestHex("guest"),
    expiresAt: now + 60_000,
  });
  const check = requester(f, identitySigner(f.state, agentToken, issuer), now);
  const response = check({
    cookie: "__Host-keyway_gw=guest",
    "x-auth-request-kind": "member",
    "x-auth-request-groups": "admin",
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers["x-auth-request-kind"], "external");
  assert.equal(response.headers["x-auth-request-groups"], undefined);
  const jwt = response.headers["x-keyway-identity"]!;
  const keys = createLocalJWKSet({ keys: [f.key.publicJwk] });
  const { payload } = await jwtVerify(jwt, keys, { issuer, audience: host });
  assert.equal(payload.kind, "external");
  assert.equal(payload.sub, grant.sub);
  assert.equal(payload.email, grant.email);
  assert.equal(payload.email_verified, true);
  assert.equal(payload.roles, undefined);
  assert.equal(payload.preferred_username, undefined);
  await assert.rejects(jwtVerify(jwt, keys, { issuer, audience: "pub.apps.example.test" }));
});

test("each mode passes the right claims and plain headers; public passes none", async () => {
  const now = Date.now();
  const f = fixture(now);
  const signer = identitySigner(f.state, agentToken, issuer)!;
  assert.ok(signer, "the agent opens the sealed key");
  const check = requester(f, signer, now);
  const jwks = createLocalJWKSet({ keys: [f.key.publicJwk] });
  const verify = (jws: string) => jwtVerify(jws, jwks, { issuer, audience: host });

  const browser = check({ cookie: "__Host-keyway_gw=session; app=1" });
  assert.equal(browser.status, 200);
  assert.equal(browser.headers["x-auth-request-user"], f.userId);
  assert.equal(browser.headers["x-auth-request-preferred-username"], "member");
  assert.equal(browser.headers["x-auth-request-email"], "member@example.test");
  assert.equal(decodeURIComponent(browser.headers["x-auth-request-name"]!), "許 同學");
  assert.match(browser.headers["x-auth-request-name"]!, /^[\x21-\x7e]+$/, "ASCII on the wire");
  assert.equal(browser.headers["x-auth-request-groups"], "member,website:admin");
  assert.equal(browser.headers["x-auth-request-picture"], undefined, "no picture without one");
  assert.equal(browser.headers.cookie, "app=1");
  const session = await verify(browser.headers["x-keyway-identity"]!);
  assert.deepEqual(decodeProtectedHeader(browser.headers["x-keyway-identity"]!), {
    alg: "ES256",
    kid: f.key.publicJwk.kid,
    typ: "JWT",
  });
  assert.equal(session.payload.sub, f.userId);
  assert.equal(session.payload.name, "許 同學");
  assert.deepEqual(session.payload.roles, ["member", "website:admin"]);
  assert.equal(session.payload.exp! - session.payload.iat!, 60);
  assert.equal(session.payload.token_id, undefined);
  assert.equal(typeof session.payload.jti, "string");

  const personal = check({ authorization: `Bearer ${f.personal}` });
  assert.equal(personal.status, 200);
  assert.equal(personal.headers.authorization, undefined, "the token never reaches the app");
  const owned = await verify(personal.headers["x-keyway-identity"]!);
  assert.equal(owned.payload.sub, f.userId);
  assert.equal(owned.payload.token_kind, "personal");
  assert.equal(owned.payload.token_id, personal.tokenId);

  const service = check({ authorization: `Bearer ${f.service}` });
  assert.equal(service.status, 200);
  const machine = await verify(service.headers["x-keyway-identity"]!);
  assert.equal(machine.payload.sub, undefined, "a service token has no subject");
  assert.equal(machine.payload.email, undefined);
  assert.equal(machine.payload.token_kind, "service");
  assert.equal(machine.payload.token_id, f.serviceId);
  assert.equal(service.headers["x-auth-request-user"], undefined);
  assert.equal(service.headers["x-keyway-token-id"], f.serviceId);

  const open = check(
    { "x-keyway-identity": "forged", "x-auth-request-user": "x" },
    f.publicRouteId,
  );
  assert.equal(open.status, 200);
  assert.deepEqual(Object.keys(open.headers), [], "public mode adds no identity at all");
});

test("every identity header is stripped from visitors by Traefik's authResponseHeaders", () => {
  const f = fixture();
  for (const name of [
    "X-Keyway-Identity",
    "X-Auth-Request-Name",
    "X-Auth-Request-Groups",
    "X-Auth-Request-Picture",
    "X-Auth-Request-User",
    "X-Auth-Request-Email",
    "X-Auth-Request-Preferred-Username",
    "X-Keyway-Token-Id",
  ])
    assert.ok((IDENTITY_HEADERS as readonly string[]).includes(name), name);
  const rendered = renderTraefik(routingProjection(f.config), {
    authUrl: "http://127.0.0.1:8082",
    certResolver: "letsencrypt",
  }) as {
    http: { middlewares: Record<string, { forwardAuth?: { authResponseHeaders: string[] } }> };
  };
  const guards = Object.values(rendered.http.middlewares).filter((item) => item.forwardAuth);
  assert.equal(guards.length, 2, "public routes run the check too");
  for (const guard of guards)
    for (const name of IDENTITY_HEADERS)
      assert.ok(guard.forwardAuth!.authResponseHeaders.includes(name), name);
});

test("audience binding, expiry and a foreign key are all rejected", async () => {
  const now = Date.now();
  const f = fixture(now);
  const signer = identitySigner(f.state, agentToken, issuer)!;
  const jws = requester(f, signer, now)({ cookie: "__Host-keyway_gw=session" }).headers[
    "x-keyway-identity"
  ]!;
  const jwks = createLocalJWKSet({ keys: [f.key.publicJwk] });
  await assert.rejects(
    jwtVerify(jws, jwks, { issuer, audience: "other.apps.example.test" }),
    /aud/,
    "another app cannot replay it",
  );
  await assert.rejects(
    jwtVerify(jws, jwks, { issuer, audience: host, currentDate: new Date(now + 61_000) }),
    /exp/,
  );
  // Clock skew is the verifier's choice; a small tolerance accepts a just-expired assertion.
  await jwtVerify(jws, jwks, {
    issuer,
    audience: host,
    currentDate: new Date(now + 61_000),
    clockTolerance: 5,
  });
  const other = generateIdentityKey();
  await assert.rejects(
    jwtVerify(
      jws,
      createLocalJWKSet({ keys: [{ ...other.publicJwk, kid: f.key.publicJwk.kid }] }),
      {
        issuer,
        audience: host,
      },
    ),
    /signature/,
  );
  const [head, , signature] = jws.split(".");
  const payload = Buffer.from(
    JSON.stringify({
      ...JSON.parse(Buffer.from(jws.split(".")[1]!, "base64url").toString()),
      roles: ["admin"],
    }),
  ).toString("base64url");
  await assert.rejects(
    jwtVerify(`${head}.${payload}.${signature}`, jwks, { issuer, audience: host }),
  );
});

test("assertions are cached per credential and route until 30 s remain", () => {
  const f = fixture();
  const key = unsealIdentityKey(f.state.identityKey!.sealed, f.state.identityKey!.kid, agentToken)!;
  const signer = new IdentitySigner(key, f.state.identityKey!.kid, issuer, 3);
  const subject = { kind: "session" as const, user: f.state.users[0]! };
  const t0 = 1_800_000_000_000;
  const first = signer.assertion("s:a", host, subject, t0);
  assert.equal(signer.assertion("s:a", host, subject, t0 + 29_000), first, "reused");
  assert.notEqual(
    signer.assertion("s:a", host, subject, t0 + 31_000),
    first,
    "renewed near expiry",
  );
  assert.notEqual(signer.assertion("s:a", "other.apps.example.test", subject, t0), first);
  assert.notEqual(signer.assertion("s:b", host, subject, t0), first);
  signer.assertion("s:c", host, subject, t0);
  assert.equal(signer.size, 3, "bounded: the oldest entry goes first");
});

test("the sealed key opens only with the right agent token and kid", () => {
  const key = generateIdentityKey();
  const sealed = sealIdentityKey(key.privateDer, key.publicJwk.kid, agentToken);
  assert.ok(unsealIdentityKey(sealed, key.publicJwk.kid, agentToken));
  assert.equal(unsealIdentityKey(sealed, key.publicJwk.kid, "another-token".padEnd(40, "y")), null);
  assert.equal(unsealIdentityKey(sealed, "A".repeat(43), agentToken), null);
  assert.equal(unsealIdentityKey(`${sealed.slice(0, -2)}AA`, key.publicJwk.kid, agentToken), null);
  assert.equal(key.publicJwk.kid, jwkThumbprint(key.publicJwk));
  assert.notEqual(sealFingerprint(agentToken), sealFingerprint(`${agentToken}z`));
  assert.ok(!sealed.includes(key.privateDer.toString("base64url").slice(-40)));
});

test("signing cost: a cached assertion is a lookup, a fresh one stays well under a millisecond", () => {
  const f = fixture();
  const signer = identitySigner(f.state, agentToken, issuer)!;
  const subject = { kind: "session" as const, user: f.state.users[0]! };
  const now = Date.now();
  for (let i = 0; i < 200; i++) signer.assertion(`warm:${i}`, host, subject, now);
  const fresh = 2000;
  let started = process.hrtime.bigint();
  for (let i = 0; i < fresh; i++) signer.assertion(`s:${i}`, host, subject, now);
  const signMicros = Number(process.hrtime.bigint() - started) / 1000 / fresh;
  const hits = 200_000;
  started = process.hrtime.bigint();
  for (let i = 0; i < hits; i++) signer.assertion("s:1", host, subject, now);
  const hitMicros = Number(process.hrtime.bigint() - started) / 1000 / hits;
  const check = requester(f, signer, now);
  started = process.hrtime.bigint();
  for (let i = 0; i < 20_000; i++) check({ cookie: "__Host-keyway_gw=session" });
  const checkMicros = Number(process.hrtime.bigint() - started) / 1000 / 20_000;
  process.stdout.write(
    `# ES256 sign ${signMicros.toFixed(1)} µs, cache hit ${hitMicros.toFixed(2)} µs, full check ${checkMicros.toFixed(1)} µs\n`,
  );
  assert.ok(signMicros < 1000, `signing ${signMicros} µs`);
  assert.ok(hitMicros < 20, `cache hit ${hitMicros} µs`);
});

test("an accepted access state carries names and the sealed key; older states still parse", () => {
  const keys = generateKeyPairSync("ed25519");
  const pub = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const priv = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const f = fixture();
  const body = canonicalJson(f.state);
  const state = acceptAccess(
    { generation: 4, body, signature: signConfig(body, priv) },
    null,
    pub,
  )!;
  assert.equal(state.users[0]!.name, "許 同學");
  assert.ok(identitySigner(state, agentToken, issuer));
  assert.equal(identitySigner(state, "wrong-token".padEnd(40, "q"), issuer), null);
  const { identityKey: _key, ...older } = f.state;
  const plain = canonicalJson({
    ...older,
    users: older.users.map(({ name: _n, ...user }) => user),
  });
  const accepted = acceptAccess(
    { generation: 4, body: plain, signature: signConfig(plain, priv) },
    null,
    pub,
  )!;
  assert.equal(identitySigner(accepted, agentToken, issuer), null, "no key: plain headers only");
});

/** Enough of Prisma for the key store and the state endpoint. */
function fakeDb() {
  type Row = {
    kid: string;
    publicJwk: IdentityJwk;
    sealed: string;
    sealedFor: string;
    createdAt: Date;
    retiredAt: Date | null;
  };
  type Where = {
    retiredAt?: null | { lt: Date };
    kid?: { in: string[] };
    OR?: [unknown, { retiredAt: { gt: Date } }];
  };
  const rows: Row[] = [];
  let generation = 1n;
  const matches = (row: Row, where: Where = {}) =>
    (where.retiredAt !== null || !row.retiredAt) &&
    (!where.retiredAt || (row.retiredAt !== null && row.retiredAt < where.retiredAt.lt)) &&
    (!where.kid || where.kid.in.includes(row.kid)) &&
    (!where.OR || !row.retiredAt || row.retiredAt > where.OR[1].retiredAt.gt);
  const keys = {
    findMany: async ({ where }: { where?: Where } = {}) =>
      rows.filter((row) => matches(row, where)).sort((a, b) => +b.createdAt - +a.createdAt),
    updateMany: async ({ where, data }: { where: Where; data: { retiredAt: Date } }) => {
      for (const row of rows) if (matches(row, where)) row.retiredAt = data.retiredAt;
      generation++;
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const kept = rows.filter((row) => !matches(row, where));
      rows.splice(0, rows.length, ...kept);
    },
    create: async ({ data }: { data: Row }) => {
      const row = { ...data, retiredAt: null };
      rows.push(row);
      generation++;
      return row;
    },
    findFirst: async ({ where }: { where: { retiredAt: null; sealedFor: string } }) =>
      rows
        .filter((row) => row.retiredAt === null && row.sealedFor === where.sealedFor)
        .sort((a, b) => +a.createdAt - +b.createdAt)[0] ?? null,
  };
  const readers = {
    gatewayAuthState: { findUnique: async () => ({ id: 1, generation }) },
    externalSession: { findMany: async () => [] },
    gatewaySession: { findMany: async () => [] },
    accessToken: { findMany: async () => [] },
    appRoute: { findMany: async () => [] },
    user: { findMany: async () => [] },
    gatewayConfigVersion: { findFirst: async () => null },
  };
  const db = {
    rows,
    gatewayIdentityKey: keys,
    ...readers,
    $transaction: async (run: (tx: unknown) => unknown) =>
      run({ $executeRaw: async () => 0, gatewayIdentityKey: keys, ...readers }),
  };
  return db;
}

test("keys: created on first use, successor published before use, old key kept for the grace period", async () => {
  forgetIdentityKey();
  const fake = fakeDb();
  const db = fake as unknown as Db;
  const at = (ms: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + ms);
  const active = async (ms: number, token = agentToken) => {
    forgetIdentityKey();
    return (await activeIdentityKey(db, token, at(ms)))!.kid;
  };
  const published = async (ms: number) =>
    (await publishedIdentityKeys(db, at(ms))).keys.map((key) => key.kid);

  const first = await active(0);
  assert.equal(await active(60_000), first, "stable");
  const due = IDENTITY_KEY_ROTATE_MS;
  assert.equal(await active(due), first, "the successor is only published at first");
  const [next, ...rest] = await published(due);
  assert.notEqual(next, first);
  assert.deepEqual(rest, [first], "both keys are published during the lead time");
  assert.equal(await active(due + IDENTITY_KEY_LEAD_MS - 1000), first);
  assert.equal(await active(due + IDENTITY_KEY_LEAD_MS + 1000), next, "switched after the lead");
  assert.deepEqual(await published(due + IDENTITY_KEY_LEAD_MS + 2000), [next, first]);
  assert.deepEqual(
    await published(due + IDENTITY_KEY_LEAD_MS + IDENTITY_KEY_GRACE_MS + 2000),
    [next],
    "the old key leaves the set after the grace period",
  );
  const later = due + IDENTITY_KEY_LEAD_MS + 5000;
  const resealed = await active(later, `${agentToken}-new`);
  assert.notEqual(resealed, next, "a new agent token gets a new key at once");
  await rotateIdentityKey(db, agentToken, { now: at(later), revokePrevious: true });
  assert.equal((await published(later)).length, 1, "an emergency rotation unpublishes old keys");
  forgetIdentityKey();
});

test("the agent stream carries the sealed key; the key set is public", async () => {
  forgetIdentityKey();
  const keys = generateKeyPairSync("ed25519");
  const db = fakeDb();
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    ...gatewayEnv,
    GATEWAY_AGENT_TOKEN: agentToken,
    GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
  });
  const app = new OpenAPIHono();
  registerGateway(app, config, db as unknown as Db);
  const response = await app.request("/api/v1/gateway-agent/stream", {
    headers: { authorization: `Bearer ${agentToken}` },
  });
  assert.equal(response.status, 200);
  const reply = (await response.json()) as { access: { body: string } };
  const aware = JSON.parse(reply.access.body) as AccessState;
  assert.ok(aware.identityKey);
  assert.ok(identitySigner(aware, agentToken, issuer));

  const published = await app.request("/.well-known/keyway-gateway-keys.json");
  assert.equal(published.status, 200);
  assert.equal(published.headers.get("cache-control"), "public, max-age=300");
  assert.equal(published.headers.get("access-control-allow-origin"), "*");
  const set = (await published.json()) as { keys: IdentityJwk[] };
  assert.deepEqual(
    set.keys.map((key) => key.kid),
    [aware.identityKey.kid],
  );
  assert.deepEqual(Object.keys(set.keys[0]!).sort(), ["alg", "crv", "kid", "kty", "use", "x", "y"]);
  forgetIdentityKey();
});
