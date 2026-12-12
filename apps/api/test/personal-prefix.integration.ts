import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { reconcileConfig } from "../src/features/app-routes/route-changes.ts";
import { testDatabaseUrl } from "./test-database.ts";
import assert from "node:assert/strict";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { createApp } from "../src/app.ts";
import { desiredConfig } from "../src/features/app-routes/config-compiler.ts";
import { routeSuffixes } from "../src/features/app-routes/suffixes.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { configIssues } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = testDatabaseUrl();
const keys = generateKeyPairSync("ed25519");
const agentToken = randomBytes(36).toString("base64url");
const flat = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.keyway.test",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
});
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.keyway.test",
  APP_ROUTE_INTERNAL_SUFFIX: "vpn.keyway.test",
  APP_ROUTE_ZONES_ENABLED: "true",
  APP_ROUTE_INFRA_SUFFIX: "infra.keyway.test",
  GATEWAY_CONFIG_SIGNING_KEY: flat.GATEWAY_CONFIG_SIGNING_KEY,
  GATEWAY_AGENT_TOKEN: agentToken,
});
const db = createDb(databaseUrl.href);
const app = createApp({ db, config, mailer: null });
const flatApp = createApp({ db, config: flat, mailer: null });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
const person = (name: string, roles: string[]) =>
  db.user.create({
    data: {
      username: name,
      email: `${name}@keyway.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const owner = await person("owner", ["member"]);
const admin = await person("admin", ["admin"]);
async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      strongVerified: true,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}
const ownerCookie = await signIn(owner.id);

const adminCookie = await signIn(admin.id);
const other = await person("other", ["member"]);
const otherCookie = await signIn(other.id);
const call = (
  cookie: string,
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  site = app,
) =>
  site.request("/api/v1" + path, {
    method,
    headers: { origin, cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const data = async <T>(response: Response, status = 200): Promise<T> => {
  assert.equal(
    response.status,
    status,
    response.ok ? "unexpected success" : (await response.clone().text()).slice(0, 120),
  );
  return (await response.json()) as T;
};
const route = "/admin/app-routes";
const prefix = "/me/personal-prefix";
const base = {
  name: "Notes",
  hostnameLabel: "notes",
  upstream: { scheme: "http", host: "10.20.0.5", port: 8080, insecure: false },
  accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
  enabled: true,
  accessRoles: [],
  sourceAllowlist: [],
  directoryRoles: [],
  listed: false,
};
type Entry = {
  id: string;
  applicationId: string;
  hostname: string;
  zone: string;
  namespace: string;
  revision: number;
};
try {
  await db.upstreamNetwork.create({ data: { cidr: "10.20.0.0/16", label: "approved" } });
  await data(await call(ownerCookie, prefix, undefined, "GET", flatApp), 400);
  assert.equal(await db.personalPrefix.count(), 0);
  await data(await call(ownerCookie, route, { ...base, zone: "MEMBER" }, "POST", flatApp), 400);
  const original = await data<Entry>(
    await call(ownerCookie, route, { ...base, hostnameLabel: "original" }, "POST", flatApp),
  );
  assert.equal(original.hostname, "original.apps.keyway.test");
  const personal = await data<Entry>(await call(ownerCookie, route, base));
  assert.equal(personal.hostname, "notes.owner.apps.keyway.test");
  assert.equal(personal.zone, "MEMBER");
  const second = await data<Entry>(await call(otherCookie, route, base));
  assert.equal(second.hostname, "notes.other.apps.keyway.test");
  await data(await call(ownerCookie, route, base), 409);
  for (const zone of ["LAB", "INFRA"])
    await data(await call(ownerCookie, route, { ...base, zone }), 403);
  const shared = await data<Entry>(await call(adminCookie, route, { ...base, zone: "LAB" }));
  assert.equal(shared.hostname, "notes.apps.keyway.test");
  await data(await call(adminCookie, route, { ...base, zone: "LAB", hostnameLabel: "owner" }), 400);
  await data(
    await call(adminCookie, route, {
      ...base,
      zone: "INFRA",
      accessPolicy: { ...base.accessPolicy, mode: "PUBLIC" },
    }),
    400,
  );
  const infra = await data<Entry>(
    await call(adminCookie, route, { ...base, zone: "INFRA", ingress: "INTERNAL" }),
  );
  assert.equal(infra.hostname, "notes.infra.keyway.test");
  const values = await db.application.findMany({ select: { slug: true } });
  assert.equal(new Set(values.map((row) => row.slug)).size, 5);
  const active = (await latestPublished(db))!.config;
  assert.equal(active.routes.length, 5);
  assert.deepEqual(configIssues(active), { global: [], routes: [] });
  const routers = renderTraefik(routingProjection(active), {
    authUrl: "http://agent",
    certResolver: "default",
  }).http.routers;
  const tls = (id: string) => (routers["app-" + id] as { tls: unknown }).tls;
  assert.deepEqual(tls(infra.id), {});
  assert.deepEqual(tls(personal.id), {});
  assert.deepEqual(tls(shared.id), {
    certResolver: "default",
    domains: [{ main: "*.apps.keyway.test" }],
  });
  assert.deepEqual(
    configIssues({
      ...active,
      routes: active.routes.map((row) =>
        row.id === infra.id ? { ...row, access: { ...row.access, mode: "PUBLIC" as const } } : row,
      ),
    }).routes.map((row) => row.routeId),
    [infra.id],
  );
  const forbiddenChange = await call(
    adminCookie,
    `${route}/${personal.id}`,
    { expectedRevision: 1, zone: "INFRA" },
    "PATCH",
  );
  assert.equal(
    (await data<{ error: string }>(forbiddenChange, 400)).error,
    "infra_owner_admin_only",
  );
  const flatDesired = await desiredConfig(db, routeSuffixes(flat)!);
  assert.deepEqual(
    new Set(flatDesired.routes.map((r) => r.id)),
    new Set([original.id, shared.id]),
    "disabled zones never fall back to shared hosts",
  );
  await data(
    await call(
      ownerCookie,
      `${route}/${personal.id}`,
      { zone: "LAB", expectedRevision: 1 },
      "PATCH",
      flatApp,
    ),
    403,
  );
  await reconcileConfig(db, flat);
  assert.deepEqual(
    new Set((await latestPublished(db))!.config.routes.map((r) => r.id)),
    new Set([original.id, shared.id]),
  );
  await reconcileConfig(db, config);
  assert.equal((await latestPublished(db))!.config.routes.length, 5);
  const mine = await data<{ prefix: string; wildcards: string[] }>(await call(ownerCookie, prefix));
  assert.equal(mine.prefix, "owner");
  assert.equal(mine.wildcards.length, 2);
  await data(await call(otherCookie, `/admin/users/${owner.id}/personal-prefix`), 403);
  const preview = await data<{ routes: { hostname: string; newHostname: string }[] }>(
    await call(ownerCookie, prefix + "/preview?prefix=renamed"),
  );
  assert.equal(preview.routes[0]?.hostname, personal.hostname);
  assert.equal(preview.routes[0]?.newHostname, "notes.renamed.apps.keyway.test");
  const move = (target: string) =>
    call(ownerCookie, prefix, { prefix: target, expectedPrefix: "owner" }, "PATCH");
  await data(await move("other"), 409);
  await data(await move("notes"), 400);
  const changed = await data<typeof preview>(await move("renamed"));
  assert.deepEqual(changed.routes, preview.routes);
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: personal.applicationId } })).url,
    "https://notes.renamed.apps.keyway.test/",
  );
  await data(await move("lost"), 409);
  await data(
    await call(
      ownerCookie,
      `${route}/${personal.id}`,
      { expectedRevision: 2, zone: "LAB" },
      "PATCH",
    ),
    403,
  );
  const reverted = await data<Entry>(
    await call(ownerCookie, `${route}/${personal.id}/revert`, {
      expectedRevision: 2,
      toRevision: 1,
    }),
  );
  assert.equal(
    reverted.hostname,
    "notes.renamed.apps.keyway.test",
    "a revert cannot reclaim a historic namespace",
  );
  const revoked = await person("olduser", ["member"]);
  await data(await call(adminCookie, `/admin/users/${revoked.id}/personal-prefix`));
  await db.user.delete({ where: { id: revoked.id } });
  const overview = await data<{ reserved: { prefix: string }[] }>(
    await call(adminCookie, "/admin/personal-prefixes"),
  );
  assert.deepEqual(
    overview.reserved.map((row) => row.prefix),
    ["olduser"],
  );
  await data(await call(adminCookie, "/admin/personal-prefixes/renamed/release", {}), 409);
  await data(await call(adminCookie, "/admin/personal-prefixes/olduser/release", {}));
  assert.equal(await db.personalPrefix.count({ where: { prefix: "olduser" } }), 0);
} finally {
  await db.$disconnect();
}
