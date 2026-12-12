import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Custom hosts over HTTP against a real database: only administrators set or change one, a host
// must be on the operator's list, and two routes never share one (409 hostname_exists).
// Run: scripts/test-integration.sh app-route-custom-host
const databaseUrl = testDatabaseUrl();
const keys = generateKeyPairSync("ed25519");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.example.test",
  APP_ROUTE_CUSTOM_HOSTS: "docs.example.org,wiki.example.org",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: "agent-".padEnd(40, "x"),
  GATEWAY_ALLOW_ANY_UPSTREAM: "false",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.appRoute.count(), 0, "Custom host checks need an empty database");
const app = createApp({ db, config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

const person = (name: string, role: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@example.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: [{ role: { connect: { key: role } } }] },
    },
  });
const admin = await person("host-admin", "admin");
const member = await person("host-member", "member");

try {
  const cookieFor = async (userId: string) => {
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
  };
  const adminCookie = await cookieFor(admin.id);
  const memberCookie = await cookieFor(member.id);
  const call = async (cookie: string, path: string, body?: unknown, method?: string) => {
    const response = await app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };
  const asAdmin = (path: string, body?: unknown, method?: string) =>
    call(adminCookie, path, body, method);
  const asMember = (path: string, body?: unknown, method?: string) =>
    call(memberCookie, path, body, method);

  const previewPath = "/admin/app-routes/custom-host-check";
  assert.equal((await asMember(previewPath, { host: "docs.example.org" })).status, 403);
  assert.equal(
    (await asAdmin(previewPath, { host: "other.example.org" })).body.error,
    "custom_host_not_allowed",
  );
  assert.equal(
    (await asAdmin(previewPath, { host: "docs.example.org" })).body.error,
    "custom_host_unavailable",
  );
  const lab = await asAdmin("/admin/app-routes/networks", { cidr: "10.20.0.0/16", label: "lab" });
  assert.equal(lab.status, 200, JSON.stringify(lab.body));
  const input = (label: string, extra: Record<string, unknown> = {}) => ({
    name: label,
    hostnameLabel: `${label}-${suffix}`,
    ingress: "INTERNAL",
    upstream: { scheme: "http", host: "10.20.20.5", port: 8080, insecure: false },
    enabled: true,
    accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    ...extra,
  });

  // The operator's list: administrators see it, members see none of it.
  const overview = await asAdmin("/admin/app-routes");
  assert.deepEqual(overview.body.customHosts, ["docs.example.org", "wiki.example.org"]);
  const memberOverview = await asMember("/admin/app-routes");
  assert.equal(memberOverview.status, 200);
  assert.deepEqual(memberOverview.body.customHosts, []);

  // Administrators create a route on a listed host; it is served there and signed as such.
  const docs = await asAdmin(
    "/admin/app-routes",
    input("docs", { customHost: "docs.example.org" }),
  );
  assert.equal(docs.status, 200, JSON.stringify(docs.body));
  assert.equal(docs.body.hostname, "docs.example.org");
  assert.equal(docs.body.customHost, "docs.example.org");
  const signed = (await latestPublished(db))!.config;
  assert.deepEqual(signed.customHosts, ["docs.example.org"]);
  assert.equal(signed.routes.find((item) => item.id === docs.body.id)?.host, "docs.example.org");

  // A host off the list is refused, and so is a second route on the same host.
  const unlisted = await asAdmin(
    "/admin/app-routes",
    input("off", { customHost: "other.example.net" }),
  );
  assert.equal(unlisted.status, 400);
  assert.equal(unlisted.body.error, "custom_host_not_allowed");
  const taken = await asAdmin(
    "/admin/app-routes",
    input("taken", { customHost: "docs.example.org" }),
  );
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error, "hostname_exists");

  // Members create and edit their own route; only administrators choose its custom host.
  const forbiddenCreate = await asMember(
    "/admin/app-routes",
    input("mine", { customHost: "wiki.example.org" }),
  );
  assert.equal(forbiddenCreate.status, 403);
  assert.equal(forbiddenCreate.body.error, "custom_host_admin_only");

  const mine = await asMember("/admin/app-routes", input("mine"));
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.customHost, null);
  const memberSetsHost = await asMember(
    `/admin/app-routes/${mine.body.id}`,
    { expectedRevision: mine.body.revision, customHost: "wiki.example.org" },
    "PATCH",
  );
  assert.equal(memberSetsHost.status, 403);
  assert.equal(memberSetsHost.body.error, "custom_host_admin_only");

  const memberRenames = await asMember(
    `/admin/app-routes/${mine.body.id}`,
    { expectedRevision: mine.body.revision, name: "Renamed by owner" },
    "PATCH",
  );
  assert.equal(memberRenames.status, 200, JSON.stringify(memberRenames.body));

  // An administrator sets it; then a member may not clear it, and a revert that would is refused.
  const adminSets = await asAdmin(
    `/admin/app-routes/${mine.body.id}`,
    { expectedRevision: memberRenames.body.revision, customHost: "wiki.example.org" },
    "PATCH",
  );
  assert.equal(adminSets.status, 200, JSON.stringify(adminSets.body));
  assert.equal(adminSets.body.hostname, "wiki.example.org");
  const memberClears = await asMember(
    `/admin/app-routes/${mine.body.id}`,
    { expectedRevision: adminSets.body.revision, customHost: null },
    "PATCH",
  );
  assert.equal(memberClears.status, 403);
  assert.equal(memberClears.body.error, "custom_host_admin_only");

  const history = await asAdmin(`/admin/app-routes/${mine.body.id}/history`);
  assert.equal(history.status, 200);
  const beforeHost = history.body.revisions.find(
    (item: { revision: number }) => item.revision === memberRenames.body.revision,
  );
  const memberReverts = await asMember(
    `/admin/app-routes/${mine.body.id}/revert`,
    { toRevision: beforeHost.revision, expectedRevision: adminSets.body.revision },
    "POST",
  );
  assert.equal(memberReverts.status, 403);
  assert.equal(memberReverts.body.error, "custom_host_admin_only");

  // The operator removes wiki.example.org from the list: the owner still saves unrelated fields,
  // and the route is no longer served. Listing a new host is still checked.
  const narrowed = createApp({
    db,
    config: { ...config, APP_ROUTE_CUSTOM_HOSTS: ["docs.example.org"] },
  });
  const renamed = await narrowed.request(`/api/v1/admin/app-routes/${mine.body.id}`, {
    method: "PATCH",
    headers: { cookie: memberCookie, origin, "content-type": "application/json" },
    body: JSON.stringify({
      expectedRevision: adminSets.body.revision,
      name: "Saved after delisting",
    }),
  });
  assert.equal(renamed.status, 200, await renamed.text());
  const afterDelisting = (await latestPublished(db))!.config;
  assert.equal(
    afterDelisting.routes.some((item) => item.id === mine.body.id),
    false,
  );
  assert.deepEqual(afterDelisting.customHosts, ["docs.example.org"]);
  const notListed = await narrowed.request(`/api/v1/admin/app-routes/${mine.body.id}`, {
    method: "PATCH",
    headers: { cookie: adminCookie, origin, "content-type": "application/json" },
    body: JSON.stringify({
      expectedRevision: adminSets.body.revision + 1,
      customHost: "other.example.net",
    }),
  });
  assert.equal(notListed.status, 400);

  process.stdout.write(
    "App route custom hosts: admin-only create, patch and revert; off-list and duplicate hosts refused; signed customHosts.\n",
  );
} finally {
  const routes = await db.appRoute.findMany({ select: { id: true, applicationId: true } });
  for (const route of routes) {
    await db.appRoute.delete({ where: { id: route.id } });
    await db.application.delete({ where: { id: route.applicationId } });
  }
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({});
  await db.session.deleteMany({ where: { userId: { in: [admin.id, member.id] } } });
  await db.user.deleteMany({ where: { id: { in: [admin.id, member.id] } } });
  await db.$disconnect();
}
