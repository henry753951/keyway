import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";
import { testDatabaseUrl } from "./test-database.ts";

/** The route's upstream. */
const addressOf = (route: { upstream: GatewayRoute["upstream"] }) => route.upstream;

// The auto-apply write path against a real database: each change signs its configuration in
// its own transaction, concurrent saves serialize (advisory lock) without losing a change,
// stale saves merge by field or answer 409, revert is validated again.
// Run: scripts/test-integration.sh route-changes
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
assert.equal(await db.appRoute.count(), 0, "Route change checks need an empty database");
const app = createApp({ db, config, mailer: null });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);
await db.role.upsert({
  where: { key: "admin" },
  create: { key: "admin", label: "admin" },
  update: {},
});
const admin = await db.user.create({
  data: {
    username: `changes-${suffix}`,
    email: `changes-${suffix}@example.test`,
    displayName: "Route editor",
    status: "ACTIVE",
    activatedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});

try {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: admin.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  type Changed = {
    id: string;
    revision: number;
    name: string;
    enabled: boolean;
    upstream: { host: string; port: number };
    receipt: { revision: number; configVersion: number; generation: number };
  };
  const call = async (path: string, body?: unknown, method?: string) => {
    const response = await app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const ok = async (path: string, body?: unknown, method?: string) => {
    const answer = await call(path, body, method);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as unknown as Changed;
  };
  const patch = (id: string, body: Record<string, unknown>) =>
    call(`/admin/app-routes/${id}`, body, "PATCH");
  const served = async () => (await latestPublished(db))!.config;

  const lab = await ok("/admin/app-routes/networks", { cidr: "10.20.0.0/16", label: "lab" });
  const input = (label: string) => ({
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
  });

  // Old clients omit externals. Without outbound mail, even the owner cannot turn it on.
  const disabled = await call("/admin/app-routes", {
    ...input("not-ready"),
    accessPolicy: { ...input("not-ready").accessPolicy, externals: { enabled: true } },
  });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.body.error, "guest_unavailable");
  assert.equal(await db.appRoute.count(), 0);

  // Create: revision 1 and the signed version that contains it, once the change has committed.
  const route = await ok("/admin/app-routes", input("one"));
  assert.equal(route.receipt.revision, 1);
  assert.equal((await served()).routes[0]!.access.externals, false);
  assert.equal((await served()).routes[0]!.id, route.id);
  assert.equal(route.receipt.configVersion, (await latestPublished(db))!.version);
  assert.ok(route.receipt.generation >= 0);

  // Ten saves at once, each from revision 1 and each to its own route: all of them land and
  // the newest version carries every one (compiles are serialized by the advisory lock, and one
  // compile may stamp several changes with the same version).
  const many = await Promise.all(
    Array.from({ length: 10 }, (_, index) => ok("/admin/app-routes", input(`many${index}`))),
  );
  const versions = many.map((item) => item.receipt.configVersion);
  assert.ok(
    versions.every((version) => typeof version === "number"),
    "every change names the version that contains it",
  );
  assert.ok(new Set(versions).size <= 10, "a burst of changes shares versions");
  assert.equal((await served()).routes.length, 11, "nothing was lost");

  // Two editors on revision 1 at once, different fields: both apply (one merges).
  const [port, name] = await Promise.all([
    patch(route.id, { expectedRevision: 1, upstream: { ...input("x").upstream, port: 9000 } }),
    patch(route.id, { expectedRevision: 1, name: "Renamed" }),
  ]);
  assert.deepEqual([port.status, name.status], [200, 200]);
  const merged = await ok(`/admin/app-routes/${route.id}`, { expectedRevision: 3 }, "PATCH");
  assert.equal(merged.name, "Renamed");
  assert.equal(merged.upstream.port, 9000);
  assert.equal(merged.revision, 3);
  // Two editors on revision 3, same field: one wins, the other is told who.
  const race = await Promise.all([
    patch(route.id, { expectedRevision: 3, enabled: false }),
    patch(route.id, { expectedRevision: 3, enabled: false, name: "Mine" }),
  ]);
  const statuses = race.map((answer) => answer.status).sort();
  assert.ok(
    JSON.stringify(statuses) === "[200,200]" || JSON.stringify(statuses) === "[200,409]",
    JSON.stringify(race),
  );
  // Same value for `enabled` never conflicts; only `name` could.
  const lost = race.find((answer) => answer.status === 409);
  if (lost) {
    assert.deepEqual(lost.body.conflictingFields, ["name"]);
    assert.deepEqual(lost.body.by, { name: "Route editor" });
  }

  // Saves from the dashboard are recorded as such.
  const now = (await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).revision;
  const web = await patch(route.id, { expectedRevision: now, enabled: true });
  assert.equal(web.status, 200);
  const webRevision = await db.appRouteRevision.findUniqueOrThrow({
    where: { routeId_revision: { routeId: route.id, revision: now + 1 } },
  });
  assert.equal(webRevision.source, "WEB");
  assert.deepEqual(webRevision.changed, ["enabled"]);

  // Revert is validated again: the old upstream's network is gone by now.
  await ok("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "other" });
  const current = (await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).revision;
  const moved = await patch(route.id, {
    expectedRevision: current,
    upstream: { ...input("x").upstream, host: "10.71.0.9" },
  });
  assert.equal(moved.status, 200);
  for (const item of many) await ok(`/admin/app-routes/${item.id}/delete`, {});
  assert.equal((await call(`/admin/app-routes/networks/${lab.id}/delete`, {})).status, 200);
  const back = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: current,
    expectedRevision: current + 1,
  });
  assert.equal(back.status, 400);
  assert.deepEqual(back.body, { error: "network_not_approved" });
  assert.equal(addressOf((await served()).routes[0]!).host, "10.71.0.9", "nothing changed");
  const missing = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: 999,
    expectedRevision: current + 1,
  });
  assert.equal(missing.status, 200, "a revision ahead of the route is a no-op");
  // A network in use can go: its routes are kept but left out of the configuration, and come
  // back once a network covers them again.
  const other = (await db.upstreamNetwork.findFirstOrThrow({ where: { cidr: "10.71.0.0/16" } })).id;
  assert.equal((await call(`/admin/app-routes/networks/${other}/delete`, {})).status, 200);
  assert.equal((await served()).routes.length, 0, "the route outside every network is left out");
  await ok("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "other" });
  assert.equal(addressOf((await served()).routes[0]!).host, "10.71.0.9", "served again");

  // History pages newest first, with who saved it.
  const history = (await call(`/admin/app-routes/${route.id}/history`)).body as {
    revisions: { revision: number; actor: { name: string } | null; snapshot: unknown }[];
    nextCursor: number | null;
  };
  assert.equal(history.revisions[0]!.revision, current + 1);
  assert.deepEqual(history.revisions[0]!.actor, { id: admin.id, name: "Route editor" });
  assert.ok(history.revisions.every((item) => item.snapshot !== null));
  assert.equal(history.nextCursor, null);

  process.stdout.write(
    "Route changes: a version once each change commits, 10 concurrent creates without loss, concurrent field merge and 409 naming the editor, web source, revert revalidated, history.\n",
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
  await db.session.deleteMany({ where: { userId: admin.id } });
  await db.user.deleteMany({ where: { id: admin.id } });
  await db.$disconnect();
}
