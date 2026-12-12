import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { digestHex } from "../src/features/app-routes/gateway-access.ts";
import { readAccessContent } from "../src/features/gateway/access-state.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Token rotation database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config, mailer: null });

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[]) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@keyway.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "PASSKEY",
          verifiedAt: new Date(),
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

async function route(slug: string, ownerId: string) {
  return db.appRoute.create({
    data: {
      hostnameLabel: slug,
      upstreamScheme: "http",
      upstreamHost: "192.0.2.40",
      upstreamPort: 8080,
      sourceAllowlist: [],
      accessMode: "SIGN_IN",
      membersEnabled: true,
      memberRolesOnly: false,
      rules: { create: { prefix: "/api", position: 0, methods: [], mode: "SSO_OR_TOKEN" } },
      application: {
        create: {
          ownerId,
          slug,
          name: slug,
          category: "Test",
          type: "FORWARD_AUTH",
          url: `https://${slug}.apps.example.test/`,
          enabled: true,
        },
      },
    },
  });
}

const post = (path: string, cookie: string, body?: unknown) =>
  api.request(path, {
    method: "POST",
    headers: { cookie, origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function issue(path: string, cookie: string, body: unknown) {
  const response = await post(path, cookie, body);
  assert.equal(response.status, 200, path);
  const result = (await response.json()) as {
    token: string;
    item: { id: string; previousValidUntil: string | null };
  };
  assert.ok(result.token);
  return result;
}

const grants = (id: string) =>
  db.accessToken.findUniqueOrThrow({
    where: { id },
    select: {
      kind: true,
      ownerId: true,
      scopes: true,
      rateLimit: true,
      directoryRateLimit: true,
      revokedAt: true,
      expiresAt: true,
      routes: { select: { routeId: true }, orderBy: { routeId: "asc" } },
    },
  });
const previous = (base: string, id: string) => `${base}/${id}/revoke-previous`;
const hours = { overlapHours: 1 };

async function checkOverlap(
  base: string,
  cookie: string,
  original: Awaited<ReturnType<typeof issue>>,
  denied: () => Promise<void>,
) {
  const id = original.item.id;
  const initial = await grants(id);
  const next = await issue(`${base}/${id}/rotate`, cookie, hours);
  assert.equal(next.item.id, id);
  assert.ok(next.token !== original.token);
  assert.ok(next.item.previousValidUntil && Date.parse(next.item.previousValidUntil) > Date.now());
  const path = previous(base, id);
  assert.equal((await post(path, "")).status, 401);
  await denied();

  // Compare the effective gateway state without writing token hashes to assertion output.
  const gateway = async () =>
    (await readAccessContent(db, { fingerprint: "rotation" })).tokens.filter(
      (row) => row.id === id,
    );
  const before = await gateway();
  assert.equal(before.length, 2);
  assert.ok(before.some((row) => row.hash === digestHex(original.token)));
  const active = before.find((row) => row.hash === digestHex(next.token));
  assert.ok(active);
  assert.deepEqual(
    active.routes,
    initial.routes.map((link) => link.routeId),
  );
  const ended = await post(path, cookie);
  assert.equal(ended.status, 200);
  assert.deepEqual(await ended.json(), { ok: true });
  const repeated = await post(path, cookie);
  assert.equal(repeated.status, 409);
  assert.deepEqual(await repeated.json(), { error: "no_previous" });
  const after = await gateway();
  assert.equal(after.length, 1);
  assert.ok(after[0]?.hash === active.hash);
  assert.deepEqual(await grants(id), initial);
  const stored = await db.accessToken.findUniqueOrThrow({ where: { id } });
  assert.ok(stored.previousHash === null && stored.previousValidUntil === null);
  return next;
}

try {
  await role("member");
  await role("admin");
  const member = await person("owner", ["member"]);
  const admin = await person("admin", ["member", "admin"]);
  const other = await person("other", ["member"]);
  const first = await route("first", member.id);
  const second = await route("second", member.id);
  const mine = "/api/v1/me/access-tokens";
  const all = "/api/v1/admin/access-tokens";
  const service = (id: string) => `/api/v1/admin/app-routes/${id}/service-tokens`;
  const personal = await issue(mine, member.cookie, {
    name: "personal",
    routeIds: [first.id],
    expiresAt: null,
  });
  const id = personal.item.id;
  const rotate = `${mine}/${id}/rotate`;
  assert.equal((await post(rotate, admin.cookie, hours)).status, 404);
  await db.session.updateMany({
    where: { userId: member.id },
    data: { verifiedAt: new Date(Date.now() - 3_600_000) },
  });
  const stale = await post(rotate, member.cookie, hours);
  assert.equal(stale.status, 403);
  assert.deepEqual(await stale.json(), { error: "recent_login_required" });
  await db.session.updateMany({ where: { userId: member.id }, data: { verifiedAt: new Date() } });
  await checkOverlap(mine, member.cookie, personal, async () => {
    assert.equal((await post(previous(mine, id), admin.cookie)).status, 404);
    assert.equal((await post(previous(service(first.id), id), member.cookie)).status, 404);
  });

  const multi = await issue(all, admin.cookie, {
    name: "multi",
    routeIds: [first.id, second.id],
    rateLimit: 42,
    expiresAt: null,
    scopes: ["GATEWAY"],
  });
  await checkOverlap(all, admin.cookie, multi, async () => {
    assert.equal((await post(previous(all, multi.item.id), member.cookie)).status, 403);
    assert.equal(
      (await post(previous(service(first.id), multi.item.id), member.cookie)).status,
      404,
    );
  });

  const single = await issue(service(first.id), member.cookie, {
    name: "single",
    scopes: ["GATEWAY", "DIRECTORY"],
    rateLimit: 25,
    directoryRateLimit: 120,
  });
  await checkOverlap(service(first.id), member.cookie, single, async () => {
    assert.equal(
      (await post(previous(service(first.id), single.item.id), other.cookie)).status,
      404,
    );
    assert.equal(
      (await post(previous(service(second.id), single.item.id), member.cookie)).status,
      404,
    );
    assert.equal((await post(previous(mine, single.item.id), member.cookie)).status, 404);
  });

  // Expired old material may still be stored until housekeeping runs.
  const current = await issue(rotate, member.cookie, hours);
  await db.accessToken.update({
    where: { id },
    data: { previousValidUntil: new Date(Date.now() - 1000) },
  });
  const expired = await post(previous(mine, id), member.cookie);
  assert.equal(expired.status, 409);
  assert.deepEqual(await expired.json(), { error: "no_previous" });
  assert.ok(
    (await db.accessToken.findUniqueOrThrow({ where: { id } })).tokenHash ===
      digestHex(current.token),
  );
} finally {
  await db.$disconnect();
}
