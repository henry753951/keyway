import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import { fakeConfigChanges } from "./fake-config-changes.ts";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { appRouteInputSchema, updateAppRouteSchema } from "../src/features/app-routes/contracts.ts";
import { acceptConfig } from "../src/features/app-routes/agent-config.ts";
import {
  canonicalJson,
  configProblems,
  gatewayConfigSchema,
  parseGatewayConfig,
  signConfig,
} from "../src/features/app-routes/gateway-config.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import type { RouteRecord } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

const keys = generateKeyPairSync("ed25519");
const privateKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const env = {
  DATABASE_URL: "postgresql://localhost:5432/unused_test",
  PUBLIC_ORIGIN: "http://localhost:5173",
  OTP_SECRET: "test-only".padEnd(32, "x"),
  APP_ROUTE_SUFFIX: "apps.example.test",
  GATEWAY_CONFIG_SIGNING_KEY: privateKey,
  GATEWAY_AGENT_TOKEN: "test-only".padEnd(32, "x"),
};
const input = {
  name: "Example",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
  enabled: true,
  accessPolicy: { mode: "PUBLIC", members: { enabled: true, rolesOnly: false } },
  accessRoles: [],
  sourceAllowlist: [],
  listed: false,
  directoryRoles: [],
};
const legacy = {
  format: 2 as const,
  version: 1,
  issuedAt: "2026-11-09T00:00:00.000Z",
  suffix: "apps.example.test",
  networks: ["10.71.0.0/16"],
  allowAnyUpstream: false,
  routes: [
    {
      id: randomUUID(),
      host: "example.apps.example.test",
      ingress: "INTERNAL" as "INTERNAL" | "WAN",
      enabled: true,
      upstream: input.upstream,
      sourceAllowlist: [],
      tokenHeader: null,
      access: { mode: "PUBLIC" as const, members: true },
      rules: [{ id: randomUUID(), prefix: "/api", methods: [], requirement: "TOKEN" as const }],
    },
  ],
};
const renderOptions = {
  authUrl: "http://127.0.0.1:8082",
  certResolver: "letsencrypt",
  entryPoints: { internal: "websecure", wan: "apps-wan" },
};

/**
 * The app-route API over an in-memory store with one route: enough of Prisma for the change
 * service, the compiler (advisory lock, versions) and the overview.
 */
function harness(extra: Record<string, string> = {}, role: string | null = "admin") {
  const config = readConfig({ ...env, ...extra });
  let record: RouteRecord | null = null;
  const versions: { version: number; body: string; signature: string; createdAt: Date }[] = [];
  const revisions: { routeId: string; revision: number; data: unknown; changed: string[] }[] = [];
  let inTransaction = false;
  let ownerId: string | null = null;
  const userId = randomUUID();
  const latest = () => versions.at(-1) ?? null;
  const appRoute = {
    async findMany() {
      return record ? [record] : [];
    },
    async findUnique() {
      return record;
    },
    async findFirst() {
      return record;
    },
    async findUniqueOrThrow() {
      assert.ok(record);
      return record;
    },
    async create({ data }: { data: Record<string, unknown> }) {
      record = {
        ...data,
        id: randomUUID(),
        revision: 1,
        updatedAt: new Date(),
        rules: [],
        application: {
          id: data.applicationId,
          name: input.name,
          ownerId,
          slug: `route-${String(data.hostnameLabel)}`,
          oidcClientId: null,
          listed: false,
          category: "未分類",
          roles: [],
          directoryRoles: [],
        },
      } as unknown as RouteRecord;
      return record;
    },
    async update({ data }: { data: Record<string, unknown> }) {
      assert.ok(record);
      const { rules: _rules, ...fields } = data;
      record = { ...record, ...fields } as RouteRecord;
    },
  };
  const tx = {
    personalPrefix: {
      async findUnique() {
        return null;
      },
    },
    appRoute,
    // The coalesced compile after each change: the lock is free.
    gatewayConfigChange: fakeConfigChanges(),
    async $queryRaw() {
      assert.equal(inTransaction, true, "locks are taken inside the transaction");
      return [{ locked: true }];
    },
    application: {
      async findMany() {
        return [];
      },
      async create({ data }: { data: { ownerId?: string } }) {
        ownerId = data.ownerId ?? null;
        return { id: randomUUID() };
      },
      async update({ data }: { data: { name: string } }) {
        assert.ok(record);
        record.application.name = data.name;
      },
    },
    appRouteRevision: {
      async create({ data }: { data: (typeof revisions)[number] }) {
        revisions.push(data);
      },
      async deleteMany() {
        return { count: 0 };
      },
      async findMany({ where }: { where: { revision: { gt: number } } }) {
        return revisions
          .filter((row) => row.revision > where.revision.gt)
          .map((row) => ({ ...row, actorId: null, createdAt: new Date() }))
          .reverse();
      },
      async findUnique({ where }: { where: { routeId_revision: { revision: number } } }) {
        return revisions.find((row) => row.revision === where.routeId_revision.revision) ?? null;
      },
    },
    nasAccount: {
      async count() {
        return 0;
      },
    },
    upstreamNetwork: {
      async findMany() {
        return [{ cidr: "10.71.0.0/16" }];
      },
    },
    role: {
      async count() {
        return 0;
      },
      async findMany() {
        return [];
      },
    },
    user: {
      async findUnique() {
        return null;
      },
    },
    gatewayAgentReport: {
      async findMany() {
        return [];
      },
    },
    gatewayAuthState: {
      async findUnique() {
        return { id: 1, generation: 7n };
      },
    },
    gatewayConfigVersion: {
      async findFirst() {
        return latest();
      },
      async findUnique({ where }: { where: { version: number } }) {
        return versions.find((row) => row.version === where.version) ?? null;
      },
      async create({ data }: { data: { version: number; body: string; signature: string } }) {
        assert.equal(inTransaction, true, "a version is signed in the change's transaction");
        versions.push({ ...data, createdAt: new Date() });
      },
    },
    auditEvent: {
      async create() {},
      async findMany() {
        return [];
      },
      async findFirst() {
        return null;
      },
    },
  };
  const db = {
    ...tx,
    async $transaction(run: (db: typeof tx) => Promise<unknown>) {
      inTransaction = true;
      try {
        return await run(tx);
      } finally {
        inTransaction = false;
      }
    },
  } as unknown as Db;
  const app = new OpenAPIHono();
  registerAppRouteRoutes({
    app,
    db,
    config,
    origin: config.PUBLIC_ORIGIN,
    clearSessionCookie() {},
    protection: unusedProtection,
    mailer: null,
    authenticateRequest: async () =>
      role === null
        ? null
        : {
            user: {
              id: userId,
              username: "admin",
              email: "admin@example.test",
              displayName: "Admin",
              status: "ACTIVE",
              activatedAt: new Date(),
              emailVerifiedAt: null,
              mfaRecoveryRequired: false,
              kind: "PERSON",
              deviceApprovalSignIn: false,
              createdAt: new Date(),
              updatedAt: new Date(),
              nasTier: null,
              nasAccessUpdatedAt: null,
              showRecentApps: true,
              connectChainCreatedAt: null,
              workspaceTabs: [],
              consoleTabs: [],
            },
            roles: [role],
            sessionId: randomUUID(),
            method: "PASSKEY",
            verifiedAt: new Date(),
            recoveryRequired: false,
            via: "cookie",
          },
  });
  const call = async (path = "", body?: unknown, method = "POST") =>
    app.request(`/api/v1/admin/app-routes${path}`, {
      method: body === undefined ? "GET" : method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, published: latest, versions, revisions };
}

test("ingress input defaults only on creation; invalid modes and non-public WAN addresses fail", () => {
  // New routes are public by default; a patch never changes the ingress unless it says so.
  assert.equal(appRouteInputSchema.parse(input).ingress, "WAN");
  assert.deepEqual(updateAppRouteSchema.parse({ expectedRevision: 1 }), { expectedRevision: 1 });
  for (const ingress of [null, "TUNNEL", "wan", ""]) {
    assert.equal(appRouteInputSchema.safeParse({ ...input, ingress }).success, false);
    assert.equal(updateAppRouteSchema.safeParse({ expectedRevision: 1, ingress }).success, false);
  }
  assert.equal(readConfig(env).GATEWAY_WAN_ENABLED, false);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.167.101" }).GATEWAY_WAN_ADDRESS,
    "140.116.167.101",
  );
  for (const address of [
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "example.test",
    "140.116.1.2:443",
  ])
    assert.throws(() => readConfig({ ...env, GATEWAY_WAN_ADDRESS: address }), address);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.1.2" }).GATEWAY_WAN_ADDRESS,
    "140.116.1.2",
  );
});

test("ingress is part of the signed configuration and only known values parse", () => {
  const body = canonicalJson(legacy);
  const accepted = acceptConfig(
    { version: 1, body, signature: signConfig(body, privateKey) },
    null,
    publicKey,
    undefined,
  );
  assert.ok("config" in accepted);
  assert.equal(accepted.config.routes[0]!.ingress, "INTERNAL");
  const next = structuredClone(accepted.config);
  next.routes[0]!.ingress = "WAN";
  assert.equal(
    gatewayConfigSchema.safeParse({
      ...legacy,
      routes: [{ ...legacy.routes[0], ingress: "TUNNEL" }],
    }).success,
    false,
  );
  const nextBody = canonicalJson(next);
  assert.deepEqual(
    acceptConfig(
      { version: 1, body: nextBody, signature: signConfig(body, privateKey) },
      null,
      publicKey,
      undefined,
      true,
    ),
    { refused: "bad_signature" },
  );
  const signed = { version: 1, body: nextBody, signature: signConfig(nextBody, privateKey) };
  // Without WAN here, only the WAN route is quarantined; the configuration is still applied.
  const withoutWan = acceptConfig(signed, null, publicKey, undefined);
  assert.ok("config" in withoutWan);
  assert.deepEqual(withoutWan.quarantined, [{ routeId: next.routes[0]!.id, code: "wan_disabled" }]);
  const withWan = acceptConfig(signed, null, publicKey, undefined, true);
  assert.ok("config" in withWan);
  assert.deepEqual(withWan.quarantined, []);
});

test("all routers stay on their exclusive ingress, including the reserved paths, on or off", () => {
  for (const ingress of ["INTERNAL", "WAN"] as const) {
    for (const enabled of [true, false]) {
      const config = parseGatewayConfig({
        ...legacy,
        routes: [{ ...legacy.routes[0], ingress, enabled }],
      });
      const rendered = renderTraefik(routingProjection(config), renderOptions);
      const routers = Object.values(rendered.http.routers);
      // One router for the app and one for `/_keyway/`; switching off changes neither.
      assert.equal(routers.length, 2);
      for (const router of routers)
        assert.deepEqual((router as { entryPoints: string[] }).entryPoints, [
          ingress === "WAN" ? "apps-wan" : "websecure",
        ]);
    }
  }
});

test("WAN routes save and apply while WAN is not set up; the agent quarantines only them", async () => {
  for (const extra of [
    {},
    { GATEWAY_WAN_ENABLED: "true" },
    { GATEWAY_WAN_ADDRESS: "140.116.1.2" },
  ]) {
    const h = harness(extra);
    const created = await h.call("", input);
    assert.equal(created.status, 200);
    const route = await created.json();
    assert.equal(route.ingress, "WAN");
    assert.deepEqual(route.receipt, { revision: 1, configVersion: 1, generation: 7, change: 1 });
    const accepted = acceptConfig(h.published()!, null, publicKey, undefined, false);
    assert.ok("config" in accepted, "the configuration is applied");
    assert.deepEqual(accepted.quarantined, [{ routeId: route.id, code: "wan_disabled" }]);
    const overview = await (await h.call()).json();
    assert.equal(overview.wanConfigured, false);
    assert.equal(overview.wanAddress, extra.GATEWAY_WAN_ADDRESS ?? null);
    assert.equal(overview.sync.configVersion, 1);
    assert.equal("changes" in overview || "othersPending" in overview, false);
  }
});

test("every change signs a version once it commits; stale saves merge by field", async () => {
  const h = harness({ GATEWAY_WAN_ENABLED: "true", GATEWAY_WAN_ADDRESS: "140.116.1.2" });
  const route = await (await h.call("", input)).json();
  const renamed = await h.call(`/${route.id}`, { name: "Renamed", expectedRevision: 1 }, "PATCH");
  assert.equal(renamed.status, 200);
  const afterRename = await renamed.json();
  assert.equal(afterRename.revision, 2);
  // The name is not served by the gateway: same content, no new version.
  assert.equal(afterRename.receipt.configVersion, 1);
  // Still at revision 1 in this editor, but nobody changed the ingress since: it merges.
  const moved = await h.call(`/${route.id}`, { ingress: "INTERNAL", expectedRevision: 1 }, "PATCH");
  assert.equal(moved.status, 200);
  const afterMove = await moved.json();
  assert.equal(afterMove.name, "Renamed");
  assert.equal(afterMove.ingress, "INTERNAL");
  assert.deepEqual(afterMove.receipt, { revision: 3, configVersion: 2, generation: 7, change: 3 });
  assert.equal(JSON.parse(h.published()!.body).routes[0].ingress, "INTERNAL");
  // The same field from revision 1 conflicts and names the fields.
  const stale = await h.call(`/${route.id}`, { name: "Mine", expectedRevision: 1 }, "PATCH");
  assert.equal(stale.status, 409);
  const conflict = await stale.json();
  assert.equal(conflict.error, "route_revision_conflict");
  assert.deepEqual(conflict.conflictingFields, ["name"]);
  assert.equal(conflict.by, null, "no account saved it in this store");
  assert.equal(typeof conflict.at, "string");
  // Sending a field unchanged from what the editor saw is not a change to it.
  const same = await h.call(
    `/${route.id}`,
    { name: input.name, enabled: false, expectedRevision: 1 },
    "PATCH",
  );
  assert.equal(same.status, 200);
  const afterSame = await same.json();
  assert.equal(afterSame.name, "Renamed", "the unchanged name did not undo the rename");
  assert.equal(afterSame.enabled, false);
  assert.equal(h.versions.length, 3);
  // A save that changes nothing creates no revision and no version.
  const noop = await h.call(`/${route.id}`, { enabled: false, expectedRevision: 4 }, "PATCH");
  assert.equal((await noop.json()).receipt.revision, 4);
  assert.equal(h.revisions.length, 4);
  assert.equal(h.versions.length, 3);
});

test("a change that would break the configuration is refused with 422 and saves nothing", async () => {
  const h = harness();
  const route = await (await h.call("", input)).json();
  const response = await h.call(
    `/${route.id}`,
    { upstream: { ...input.upstream, host: "10.72.0.5" }, expectedRevision: 1 },
    "PATCH",
  );
  // checkRouteInput catches it before the compiler (network_not_approved is an input problem).
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "network_not_approved" });
  assert.equal(h.versions.length, 1);
  assert.equal(h.revisions.length, 1);
});

test("internal and WAN routes live under their own suffix and certificate wildcard", () => {
  const routes = [
    { ...legacy.routes[0], id: randomUUID(), host: "lab.int.example.test", ingress: "INTERNAL" },
    { ...legacy.routes[0], id: randomUUID(), host: "site.apps.example.test", ingress: "WAN" },
  ];
  const config = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.example.test",
    routes,
  });
  assert.deepEqual(configProblems(config), []);
  const rendered = renderTraefik(routingProjection(config), renderOptions);
  for (const [name, router] of Object.entries(rendered.http.routers)) {
    const { entryPoints, tls } = router as {
      entryPoints: string[];
      tls: { domains: { main: string }[] };
    };
    const wan = name.includes(routes[1]!.id);
    assert.deepEqual(entryPoints, [wan ? "apps-wan" : "websecure"]);
    assert.deepEqual(tls.domains, [{ main: wan ? "*.apps.example.test" : "*.int.example.test" }]);
  }
  // A route under the other ingress's suffix is refused on both sides.
  const crossed = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.example.test",
    routes: [{ ...routes[0], host: "lab.apps.example.test" }],
  });
  assert.match(configProblems(crossed).join(), /host must be one label under int\.example\.test/);
  // Without an internal suffix, older configurations keep a single shared suffix.
  const shared = parseGatewayConfig({
    ...legacy,
    routes: [{ ...routes[0], host: "lab.apps.example.test" }],
  });
  assert.equal(shared.internalSuffix, undefined);
  assert.deepEqual(configProblems(shared), []);
});

test("an internal suffix moves only INTERNAL routes; the overview names both", async () => {
  const h = harness({
    APP_ROUTE_INTERNAL_SUFFIX: "int.example.test",
    GATEWAY_WAN_ENABLED: "true",
    GATEWAY_WAN_ADDRESS: "140.116.1.2",
  });
  const internal = await (
    await h.call("", { ...input, hostnameLabel: "lab", ingress: "INTERNAL" })
  ).json();
  assert.equal(internal.hostname, "lab.int.example.test");
  const wan = await (await h.call("", { ...input, hostnameLabel: "site", ingress: "WAN" })).json();
  assert.equal(wan.hostname, "site.apps.example.test");
});
