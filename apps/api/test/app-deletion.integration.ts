import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run: scripts/test-integration.sh app-deletion
const databaseUrl = testDatabaseUrl();
const keys = generateKeyPairSync("ed25519");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.example.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: "agent-".padEnd(40, "x"),
  GATEWAY_ALLOW_ANY_UPSTREAM: "false",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.appRoute.count(), 0, "Deletion checks need an empty isolated database");
const app = createApp({ db, config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);
const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
const person = (name: string, roleKey: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@example.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: [{ role: { connect: { key: roleKey } } }] },
    },
  });
const owner = await person("del-owner", "member");
const other = await person("del-other", "member");
const adminUser = await person("del-admin", "admin");
const people = [owner.id, other.id, adminUser.id];
/** A signed-in browser session's cookie for this person. */
async function bearerFor(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

try {
  const ownerToken = await bearerFor(owner.id);
  const otherToken = await bearerFor(other.id);
  const adminToken = await bearerFor(adminUser.id);
  const call = (path: string, token: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie: token,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  await db.upstreamNetwork.create({ data: { cidr: "10.20.0.0/16", label: "lab" } });
  const createRoute = async (label: string, token = ownerToken) => {
    const response = await call("/admin/app-routes", token, {
      name: label,
      hostnameLabel: `${label}-${suffix}`,
      upstream: { scheme: "http", host: "10.20.20.5", port: 8080, insecure: false },
      enabled: true,
      accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
      accessRoles: [],
      sourceAllowlist: [],
      listed: true,
      directoryRoles: [],
    });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as { id: string; applicationId: string; hostname: string };
  };
  const served = async () => (await latestPublished(db))?.config.routes.map((r) => r.id) ?? [];

  const first = await createRoute("first");
  const second = await createRoute("second");
  const third = await createRoute("third");
  // Created routes are served at once.
  assert.deepEqual(new Set(await served()), new Set([first.id, second.id, third.id]));

  // A route deletion takes effect at once, compiled in the deleting transaction.
  const deleted = await call(`/admin/app-routes/${first.id}/delete`, ownerToken, {});
  const deletedBody = (await deleted.json()) as { gatewayVersion: number; removalPending: boolean };
  assert.equal(deletedBody.removalPending, false);
  assert.equal(deletedBody.gatewayVersion, (await latestPublished(db))!.version);
  assert.deepEqual(new Set(await served()), new Set([second.id, third.id]));

  // App deletion: an impact preview first; only the owner or an admin sees it.
  const sso = await db.application.create({
    data: {
      slug: `sso-${suffix}`,
      name: "Grafana sign-in",
      category: "Monitoring",
      type: "OIDC",
      url: "https://grafana.example.test/",
      ownerId: owner.id,
    },
  });
  await db.appRoute.update({ where: { id: second.id }, data: { ssoApplicationId: sso.id } });
  await db.applicationLink.create({
    data: {
      applicationId: second.applicationId,
      label: "LAN",
      url: "http://10.20.20.5/",
      position: 0,
    },
  });
  assert.equal(
    (await call(`/admin/apps/${second.applicationId}/deletion`, otherToken)).status,
    404,
  );
  const impact = (await (
    await call(`/admin/apps/${second.applicationId}/deletion`, ownerToken)
  ).json()) as {
    route: { id: string; hostname: string; served: boolean };
    linkedSignIn: { slug: string };
    links: number;
  };
  assert.equal(impact.route.id, second.id);
  assert.equal(impact.route.served, true);
  assert.equal(impact.route.hostname, second.hostname);
  assert.equal(impact.linkedSignIn.slug, sso.slug);
  assert.equal(impact.links, 1);
  const ssoImpact = (await (await call(`/admin/apps/${sso.id}/deletion`, ownerToken)).json()) as {
    signInFor: { id: string } | null;
    route: null;
  };
  assert.equal(ssoImpact.signInFor?.id, second.id);
  assert.equal(ssoImpact.route, null);

  // Deleting a route-backed app deletes its route and removes it from the gateway at once.
  assert.equal(
    (await call(`/admin/apps/${second.applicationId}/delete`, otherToken, {})).status,
    404,
  );
  const removed = await call(`/admin/apps/${second.applicationId}/delete`, ownerToken, {});
  const removedBody = (await removed.json()) as {
    gatewayVersion: number | null;
    removalPending: boolean;
  };
  assert.equal(removed.status, 200);
  assert.ok(removedBody.gatewayVersion);
  assert.equal(removedBody.removalPending, false);
  assert.equal(await db.appRoute.count({ where: { id: second.id } }), 0);
  assert.equal(await db.application.count({ where: { id: second.applicationId } }), 0);
  assert.deepEqual(await served(), [third.id]);
  assert.ok(
    await db.application.findUnique({ where: { id: sso.id } }),
    "the linked sign-in app stays",
  );
  assert.equal(
    await db.auditEvent.count({ where: { action: "app_route.delete", targetId: second.id } }),
    1,
  );

  // A plain app deletes without touching the gateway.
  const before = (await latestPublished(db))!.version;
  assert.deepEqual(await (await call(`/admin/apps/${sso.id}/delete`, ownerToken, {})).json(), {
    ok: true,
    gatewayVersion: null,
    removalPending: false,
  });
  assert.equal((await latestPublished(db))!.version, before);

  // First-party apps are deletable too; the preview warns what else stops working.
  const portalApp = await db.application.upsert({
    where: { slug: "keyway" },
    create: {
      slug: "keyway",
      name: "Keyway",
      category: "x",
      type: "BOOKMARK",
      url: "https://keyway.test/",
    },
    update: {},
  });
  const nas = await db.application.create({
    data: {
      slug: "nas",
      name: "NAS",
      category: "x",
      type: "OIDC",
      url: "https://nas.test/",
      oidcClientId: config.NAS_OIDC_CLIENT_ID,
      requiresNasAccount: true,
    },
  });
  const portalImpact = (await (
    await call(`/admin/apps/${portalApp.id}/deletion`, adminToken)
  ).json()) as { warnings: string[] };
  assert.equal(portalImpact.warnings.length, 1);
  const nasImpact = (await (await call(`/admin/apps/${nas.id}/deletion`, adminToken)).json()) as {
    warnings: string[];
  };
  assert.ok(nasImpact.warnings.some((warning) => warning.includes("NAS 將無法再用 Keyway 登入")));
  const plainImpact = (await (
    await call(`/admin/apps/${third.applicationId}/deletion`, ownerToken)
  ).json()) as {
    warnings: string[];
  };
  assert.deepEqual(plainImpact.warnings, []);
  // Members still cannot reach first-party apps (they are administrator-managed).
  assert.equal((await call(`/admin/apps/${portalApp.id}/deletion`, otherToken)).status, 404);
  assert.equal((await call(`/admin/apps/${portalApp.id}/delete`, adminToken, {})).status, 200);
  assert.equal((await call(`/admin/apps/${nas.id}/delete`, adminToken, {})).status, 200);
  assert.equal(await db.application.count({ where: { id: { in: [portalApp.id, nas.id] } } }), 0);

  process.stdout.write(
    "Deletion: route deletes apply at once, app impact preview, route-backed app deletion removes the route at once, linked sign-in app stays, first-party apps deletable with warnings.\n",
  );
} finally {
  const routes = await db.appRoute.findMany({ select: { id: true, applicationId: true } });
  for (const route of routes) {
    await db.appRoute.delete({ where: { id: route.id } });
    await db.application.delete({ where: { id: route.applicationId } });
  }
  await db.application.deleteMany({ where: { ownerId: { in: people } } });
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({});
  await db.session.deleteMany({ where: { userId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
