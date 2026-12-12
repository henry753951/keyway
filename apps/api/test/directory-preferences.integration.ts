import assert from "node:assert/strict";
import { gatewayEnv } from "./gateway-env.ts";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { recordTokenUsage } from "../src/features/access-tokens/usage.ts";
import { flushDirectoryUsage } from "../src/features/app-directory/routes.ts";
import { flushOpened, recordOpened } from "../src/features/directory/opened.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run against the existing dedicated local/CI test database, never the application database.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const config = readConfig({ ...process.env, ...gatewayEnv });
const api = createApp({ db, config });
const prefix = `directory-${randomUUID().slice(0, 8)}`;
const users = [randomUUID(), randomUUID(), randomUUID()];
const applications: string[] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const roleId = randomUUID();
const routeId = randomUUID();
const tokens = [sessionToken(), sessionToken(), sessionToken()];

function request(user: number | null, suffix = "", body?: object, origin = config.PUBLIC_ORIGIN) {
  return api.request(`/api/v1/apps${suffix}`, {
    method: suffix ? "POST" : "GET",
    headers: {
      origin,
      ...(user === null
        ? {}
        : { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` }),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function preference(user: number) {
  return db.applicationPreference.findUniqueOrThrow({
    where: { userId_applicationId: { userId: users[user]!, applicationId: applications[0]! } },
  });
}

function adminRequest(user: number | null, body?: object, origin = config.PUBLIC_ORIGIN) {
  return api.request(`/api/v1/admin/apps${body ? `/${applications[3]}` : ""}`, {
    method: body ? "PATCH" : "GET",
    headers: {
      origin,
      ...(user === null
        ? {}
        : { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` }),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function directAccess(user: number) {
  const params = new URLSearchParams({
    route: routeId,
    returnTo: `https://${prefix}.apps.example.test/`,
    state: "s".repeat(32),
  });
  return api.request(`/api/v1/gateway/authorize?${params}`, {
    headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` },
  });
}

try {
  await db.role.create({ data: { id: roleId, key: prefix, label: prefix } });
  const adminRole = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "Administrator" },
  });
  const memberRole = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "Member" },
  });
  for (let index = 0; index < users.length; index++) {
    await db.user.create({
      data: {
        id: users[index]!,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@lab.example`,
        displayName: prefix,
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: {
          create: [
            { roleId },
            ...(index === 0 ? [{ roleId: memberRole.id }] : []),
            ...(index === 2 ? [{ roleId: adminRole.id }] : []),
          ],
        },
        sessions: {
          create: {
            tokenHash: sessionDigest(tokens[index]!),
            authMethod: "PASSKEY",
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
  }
  for (let index = 0; index < 3; index++) {
    await db.application.create({
      data: {
        id: applications[index]!,
        slug: `${prefix}-${index}`,
        name: prefix,
        category: prefix,
        type: "BOOKMARK",
        url: "https://docs.example",
        enabled: index !== 2,
        listed: index !== 1,
        roles: { create: { roleId } },
        directoryRoles: { create: { roleId } },
      },
    });
  }
  const favorite = `/${applications[0]}/favorite`;
  const opened = `/${applications[0]}/opened`;
  assert.equal((await request(null, favorite, { favorite: true })).status, 401);
  assert.equal(
    (await request(0, favorite, { favorite: true }, "https://evil.example")).status,
    403,
  );
  assert.equal((await request(0, favorite, { favorite: true, userId: users[1] })).status, 400);
  for (const id of [applications[1], applications[2], randomUUID()]) {
    assert.equal((await request(0, `/${id}/favorite`, { favorite: true })).status, 404);
    assert.equal((await request(0, `/${id}/opened`)).status, 404);
  }
  assert.equal((await request(0, favorite, { favorite: true })).status, 200);
  assert.equal((await preference(0)).favorite, true);
  const secondResponse = await request(1);
  assert.equal(secondResponse.headers.get("cache-control"), "private, no-store");
  const second = (await secondResponse.json()) as {
    id: string;
    favorite: boolean;
    lastOpenedAt: string | null;
  }[];
  assert.equal(second.length, 1);
  assert.equal(second[0]?.favorite, false);
  assert.equal(second[0]?.lastOpenedAt, null);
  assert.equal((await request(1, favorite, { favorite: false })).status, 200);
  assert.equal((await preference(0)).favorite, true);
  assert.equal((await preference(1)).favorite, false);
  const concurrent = await Promise.all([
    request(0, favorite, { favorite: true }),
    request(0, opened),
  ]);
  assert.deepEqual(
    concurrent.map((response) => response.status),
    [200, 200],
  );
  // Opens are collected and written together; the person's own list shows them at once.
  const listed = (await (await request(0)).json()) as { id: string; lastOpenedAt: string }[];
  assert.ok(listed.find((entry) => entry.id === applications[0])?.lastOpenedAt);
  await flushDirectoryUsage(db);
  const saved = await preference(0);
  assert.equal(saved.favorite, true);
  assert.ok(saved.lastOpenedAt);
  // A late flush with an older time never moves "last opened" backwards.
  recordOpened(users[0]!, applications[0]!, saved.lastOpenedAt.getTime() - 60_000);
  recordOpened(users[0]!, randomUUID(), Date.now());
  await flushOpened(db);
  assert.deepEqual((await preference(0)).lastOpenedAt, saved.lastOpenedAt);

  // Token use from many requests is written in one statement, newest time kept.
  const usedToken = await db.accessToken.create({
    data: {
      tokenHash: `usage-${prefix}`,
      prefix: "kw_usage",
      name: "usage",
      kind: "SERVICE",
      lastUsedAt: new Date(Date.now() + 60_000),
      useCount: 5,
    },
  });
  const used = Date.now();
  assert.equal(
    await recordTokenUsage(db, [
      { tokenId: usedToken.id, count: 2, lastUsedAt: used },
      { tokenId: usedToken.id, count: 3, lastUsedAt: used - 1000 },
      { tokenId: randomUUID(), count: 1, lastUsedAt: used },
    ]),
    1,
  );
  const usage = await db.accessToken.findUniqueOrThrow({ where: { id: usedToken.id } });
  assert.equal(usage.useCount, 10n);
  assert.equal(usage.lastUsedAt?.getTime(), usedToken.lastUsedAt!.getTime(), "never backwards");
  await recordTokenUsage(db, [{ tokenId: usedToken.id, count: 1, lastUsedAt: used + 120_000 }]);
  assert.equal(
    (await db.accessToken.findUniqueOrThrow({ where: { id: usedToken.id } })).lastUsedAt?.getTime(),
    used + 120_000,
  );
  await db.accessToken.delete({ where: { id: usedToken.id } });
  assert.equal(
    await db.applicationPreference.count({
      where: { userId: users[0]!, applicationId: applications[0]! },
    }),
    1,
  );
  // Visibility does not grant access, and hiding an app does not revoke access.
  await db.application.create({
    data: {
      id: applications[3]!,
      slug: `${prefix}-3`,
      name: prefix,
      category: prefix,
      type: "FORWARD_AUTH",
      url: "https://tools.example/",
      enabled: true,
      roles: { create: { role: { connect: { key: "member" } } } },
      directoryRoles: { create: { roleId } },
    },
  });
  await db.appRoute.create({
    data: {
      id: routeId,
      hostnameLabel: prefix,
      applicationId: applications[3]!,
      upstreamScheme: "http",
      upstreamHost: "10.20.0.46",
      upstreamPort: 5000,
      memberRolesOnly: true,
      sourceAllowlist: [],
    },
  });
  assert.equal((await adminRequest(null, { directoryRoles: ["admin"] })).status, 401);
  assert.equal(
    (await adminRequest(0, { directoryRoles: ["admin"] })).status,
    404,
    "members cannot see admin-managed apps",
  );
  assert.equal(
    (await adminRequest(2, { directoryRoles: ["admin"] }, "https://evil.example")).status,
    403,
  );
  for (const directoryRoles of [[], ["admin", "admin"], ["unknown-role"]]) {
    assert.equal((await adminRequest(2, { directoryRoles })).status, 400);
  }
  assert.equal((await directAccess(0)).status, 303);
  assert.equal((await directAccess(1)).status, 403);
  const notice = { reason: "儲存服務維護", alternativeUrl: "https://docs.example/" };
  assert.equal((await adminRequest(null, { maintenance: notice })).status, 401);
  assert.equal((await adminRequest(0, { maintenance: notice })).status, 404);
  assert.equal(
    (await adminRequest(2, { maintenance: notice }, "https://evil.example")).status,
    403,
  );
  for (const maintenance of [
    { ...notice, reason: " " },
    { ...notice, reason: "x".repeat(501) },
    { ...notice, alternativeUrl: "javascript:alert(1)" },
    { ...notice, alternativeUrl: "https://user:password@docs.example/" },
    { ...notice, alternativeUrl: "http://docs.example/" },
    { ...notice, alternativeUrl: "https://docs.example/?token=private" },
    { ...notice, alternativeUrl: "https://docs.example/#fragment" },
    { ...notice, enabled: false },
  ]) {
    assert.equal((await adminRequest(2, { maintenance })).status, 400);
  }
  const maintained = await adminRequest(2, {
    maintenance: { ...notice, reason: ` ${notice.reason} ` },
  });
  assert.equal(maintained.status, 200);
  assert.deepEqual(((await maintained.json()) as { maintenance: object }).maintenance, notice);
  assert.equal((await directAccess(0)).status, 303);
  const directory = (await (await request(0)).json()) as {
    id: string;
    maintenance: object | null;
  }[];
  assert.deepEqual(directory.find((app) => app.id === applications[3])?.maintenance, notice);
  assert.equal((await adminRequest(2, { name: `${prefix}-renamed` })).status, 200);
  const persisted = await db.application.findUniqueOrThrow({ where: { id: applications[3]! } });
  assert.equal(persisted.maintenanceReason, notice.reason);
  assert.equal(persisted.maintenanceAlternativeUrl, notice.alternativeUrl);
  assert.equal(persisted.enabled, true);
  assert.equal((await adminRequest(2, { maintenance: null })).status, 200);
  const cleared = await db.application.findUniqueOrThrow({ where: { id: applications[3]! } });
  assert.equal(cleared.maintenanceReason, null);
  assert.equal(cleared.maintenanceAlternativeUrl, null);
  await assert.rejects(
    db.application.update({
      where: { id: applications[3]! },
      data: { maintenanceReason: " " },
    }),
  );
  assert.ok(
    await db.auditEvent.findFirst({
      where: {
        actorId: users[2]!,
        targetId: applications[3]!,
        action: "application.update",
        detail: {
          path: ["fields"],
          array_contains: ["maintenanceReason", "maintenanceAlternativeUrl"],
        },
      },
    }),
  );
  const hidden = await adminRequest(2, { directoryRoles: ["admin"] });
  assert.equal(hidden.status, 200);
  const hiddenDto = (await hidden.json()) as { roles: string[]; directoryRoles: string[] };
  assert.deepEqual(hiddenDto.roles, ["member"]);
  assert.deepEqual(hiddenDto.directoryRoles, ["admin"]);
  assert.equal(
    ((await (await request(0)).json()) as { id: string }[]).some(
      (app) => app.id === applications[3],
    ),
    false,
  );
  assert.equal((await request(0, `/${applications[3]}/favorite`, { favorite: true })).status, 404);
  assert.equal((await directAccess(0)).status, 303);
  // Route-owned grants cannot be changed through the application directory.
  assert.equal((await adminRequest(2, { roles: ["admin"] })).status, 409);
  await db.application.update({
    where: { id: applications[3]! },
    data: { roles: { deleteMany: {}, create: { role: { connect: { key: "admin" } } } } },
  });
  assert.equal((await directAccess(0)).status, 403);
  assert.equal((await directAccess(2)).status, 303);
  assert.equal((await adminRequest(2, { listed: false })).status, 200);
  assert.equal((await directAccess(2)).status, 303);
  assert.equal(
    ((await (await request(2)).json()) as { id: string }[]).some(
      (app) => app.id === applications[3],
    ),
    false,
  );

  // 最近使用 visibility is a per-account setting.
  const settings = (user: number, body?: unknown) =>
    api.request("/api/v1/me/directory-settings", {
      method: body === undefined ? "GET" : "PUT",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  assert.deepEqual(await (await settings(0)).json(), { showRecent: true });
  assert.equal((await settings(0, { showRecent: false })).status, 200);
  assert.deepEqual(await (await settings(0)).json(), { showRecent: false });
  assert.deepEqual(
    await (await settings(1)).json(),
    { showRecent: true },
    "settings are per account",
  );
  assert.equal((await settings(0, { showRecent: "no" })).status, 400);
  assert.equal(
    (await api.request("/api/v1/me/directory-settings")).status,
    401,
    "signed-out callers have no settings",
  );

  // Legacy create callers get a copied initial visibility, then the two scopes stay independent.
  const legacy = await api.request("/api/v1/admin/apps", {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[2]}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      slug: `${prefix}-legacy`,
      name: prefix,
      category: prefix,
      type: "BOOKMARK",
      url: "https://docs.example/",
      roles: ["member"],
    }),
  });
  assert.equal(legacy.status, 201);
  const legacyApp = await db.application.findUniqueOrThrow({
    where: { slug: `${prefix}-legacy` },
    include: { directoryRoles: { include: { role: true } } },
  });
  applications.push(legacyApp.id);
  assert.deepEqual(
    legacyApp.directoryRoles.map((rule) => rule.role.key),
    ["member"],
  );
  assert.ok(
    await db.auditEvent.findFirst({
      where: {
        actorId: users[2]!,
        targetId: applications[3]!,
        action: "application.update",
        detail: { path: ["fields"], array_contains: ["directoryRoles"] },
      },
    }),
  );
  // Revoked visibility cannot be recovered through previously stored favorites/recent usage.
  await db.userRole.delete({ where: { userId_roleId: { userId: users[0]!, roleId } } });
  assert.deepEqual(await (await request(0)).json(), []);
  assert.equal((await request(0, favorite, { favorite: false })).status, 404);
  assert.equal((await request(0, opened)).status, 404);
  console.log(
    "Directory: private preferences, independent visibility/access, validated maintenance notices, direct access and revocation passed.",
  );
} finally {
  await db.appRoute.deleteMany({ where: { id: routeId } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.application.deleteMany({ where: { id: { in: applications } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.role.deleteMany({ where: { id: roleId } });
  await db.$disconnect();
}
