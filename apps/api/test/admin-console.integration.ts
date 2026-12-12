import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

/**
 * 管理主控台 reads: the account list's status, role and passkey filters with exact totals,
 * its sorts across cursor pages, and the audit log's filters.
 */
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config });
const prefix = `console-${randomUUID().slice(0, 8)}`;
const ids = Array.from({ length: 56 }, () => randomUUID());
const eventIds: string[] = [];
const adminToken = sessionToken();
const memberToken = sessionToken();
const cookie = (token: string) => ({
  cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
});

type Page = {
  items: { id: string; passkeys: number; status: string; displayName: string }[];
  nextCursor: string | null;
  total: number;
};
async function users(params: Record<string, string>, token = adminToken) {
  const response = await api.request(
    `/api/v1/admin/users?${new URLSearchParams({ query: prefix, ...params })}`,
    { headers: cookie(token) },
  );
  return { status: response.status, body: (await response.json()) as Page };
}
async function audit(params: Record<string, string>, token = adminToken) {
  const response = await api.request(`/api/v1/admin/audit?${new URLSearchParams(params)}`, {
    headers: cookie(token),
  });
  return {
    status: response.status,
    body: (await response.json()) as { id: string; action: string; actorId: string | null }[],
  };
}

try {
  const roles = await Promise.all(
    ["admin", "member"].map((key) =>
      db.role.upsert({ where: { key }, update: {}, create: { key, label: key } }),
    ),
  );
  // 0: admin; 1–3 pending; 4–5 disabled; the rest active members. 0, 6 and 7 have passkeys.
  await db.user.createMany({
    data: ids.map((id, index) => ({
      id,
      username: `${prefix}-${String(index).padStart(2, "0")}`,
      email: `${prefix}-${index}@example.test`,
      displayName: `${prefix} ${String(55 - index).padStart(2, "0")}`,
      status:
        index >= 1 && index <= 3 ? "PENDING" : index === 4 || index === 5 ? "DISABLED" : "ACTIVE",
      activatedAt: index >= 1 && index <= 3 ? null : new Date(),
      createdAt: new Date(Date.UTC(2099, 0, 1, 0, index)),
    })),
  });
  await db.userRole.createMany({
    data: ids.map((userId, index) => ({ userId, roleId: (index === 0 ? roles[0] : roles[1])!.id })),
  });
  await db.passkeyCredential.createMany({
    data: [0, 6, 7].map((index) => ({
      userId: ids[index]!,
      credentialId: `${prefix}-cred-${index}`,
      publicKey: Buffer.from("test-only"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    })),
  });
  await db.session.createMany({
    data: [
      [ids[0]!, adminToken],
      [ids[6]!, memberToken],
    ].map(([userId, token]) => ({
      userId: userId!,
      verifiedAt: new Date(),
      tokenHash: sessionDigest(token!),
      strongVerified: true,
      authMethod: "PASSKEY" as const,
      expiresAt: new Date(Date.now() + 600_000),
    })),
  });

  assert.equal((await api.request("/api/v1/version")).status, 401);
  const release = await api.request("/api/v1/version", { headers: cookie(memberToken) });
  assert.equal(release.status, 200);
  assert.deepEqual(await release.json(), { version: config.KEYWAY_VERSION ?? null });
  assert.equal((await users({}, memberToken)).status, 403);
  assert.equal((await users({ status: "nope" })).status, 400);
  assert.equal((await users({ role: "Bad Role" })).status, 400);

  const everyone = await users({});
  assert.equal(everyone.body.total, 56);
  assert.equal(everyone.body.items.length, 50);
  assert.equal(everyone.body.items.find((user) => user.id === ids[6])?.passkeys, 1);

  const pending = await users({ status: "PENDING" });
  assert.equal(pending.body.total, 3);
  assert.deepEqual(new Set(pending.body.items.map((user) => user.status)), new Set(["PENDING"]));
  assert.equal((await users({ status: "DISABLED" })).body.total, 2);
  assert.equal((await users({ role: "admin" })).body.total, 1);
  assert.equal((await users({ passkey: "yes" })).body.total, 3);
  const noPasskey = await users({ passkey: "no", status: "ACTIVE" });
  assert.equal(noPasskey.body.total, 56 - 3 - 2 - 3);
  assert.ok(noPasskey.body.items.every((user) => user.passkeys === 0));

  // Name order across two pages: no account skipped or repeated.
  const first = await users({ sort: "name" });
  const second = await users({ sort: "name", before: first.body.nextCursor ?? "" });
  const names = [...first.body.items, ...second.body.items].map((user) => user.displayName);
  assert.equal(names.length, 56);
  assert.deepEqual(names, [...names].sort());
  const oldest = await users({ sort: "oldest" });
  assert.equal(oldest.body.items[0]!.id, ids[0]);

  // Audit filters.
  const base = Date.UTC(2099, 1, 1);
  const events = [
    { action: "auth.passkey", actorId: ids[6]!, targetType: "user", targetId: ids[6]!, at: 0 },
    { action: "auth.email.send", actorId: null, targetType: "user", targetId: ids[7]!, at: 1 },
    {
      action: "app_route.update",
      actorId: ids[0]!,
      targetType: "app_route",
      targetId: prefix,
      at: 2,
    },
    { action: "user.update", actorId: ids[0]!, targetType: "user", targetId: ids[6]!, at: 3 },
    { action: "authz.other", actorId: ids[0]!, targetType: "user", targetId: ids[7]!, at: 4 },
  ];
  for (const event of events) {
    const id = randomUUID();
    eventIds.push(id);
    await db.auditEvent.create({
      data: {
        id,
        actorId: event.actorId,
        action: event.action,
        targetType: event.targetType,
        targetId: event.targetId,
        outcome: "success",
        createdAt: new Date(base + event.at * 60_000),
      },
    });
  }
  const window = {
    from: new Date(base).toISOString(),
    to: new Date(base + 10 * 60_000).toISOString(),
  };
  assert.equal((await audit(window, memberToken)).status, 403);
  assert.equal((await audit({ from: window.to, to: window.from })).status, 400);
  assert.equal((await audit(window)).body.length, 5);
  assert.deepEqual(
    (await audit({ ...window, action: "auth" })).body.map((event) => event.action),
    ["auth.email.send", "auth.passkey"],
    "a prefix matches whole dotted segments only",
  );
  assert.deepEqual(
    (await audit({ ...window, actor: "system" })).body.map((event) => event.action),
    ["auth.email.send"],
  );
  assert.equal((await audit({ ...window, actor: ids[0]! })).body.length, 3);
  assert.equal((await audit({ ...window, targetType: "app_route" })).body.length, 1);
  assert.deepEqual(
    (await audit({ ...window, subject: ids[6]! })).body.map((event) => event.action),
    ["user.update", "auth.passkey"],
  );
  assert.equal(
    (await audit({ ...window, to: new Date(base + 2 * 60_000).toISOString() })).body.length,
    2,
  );
  const call = (path: string, method: string, data?: object, token = adminToken) =>
    api.request("/api/v1/admin/" + path, {
      method,
      headers: {
        ...cookie(token),
        origin: config.PUBLIC_ORIGIN,
        ...(data ? { "content-type": "application/json" } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  assert.equal((await call("roles", "POST", { name: prefix }, memberToken)).status, 403);
  assert.equal(
    (await call(`roles/${roles[0]!.id}/members`, "POST", { userId: ids[6] })).status,
    409,
  );
  const created = await call("roles", "POST", { name: prefix });
  assert.equal(created.status, 201);
  const team = (await created.json()) as { id: string; key: string };
  assert.match(team.key, /^team:[0-9a-f]{8}$/);
  const path = "roles/" + team.id;
  assert.equal((await call(path + "/members", "POST", { userId: ids[6] })).status, 200);
  assert.equal((await users({}, memberToken)).status, 401);
  const edit = await call("users/" + ids[6], "PATCH", {
    roles: ["member", "admin"],
    expectedRoles: ["member", team.key],
  });
  assert.equal(edit.status, 200);
  assert.deepEqual(((await edit.json()) as { roles: string[] }).roles.sort(), [
    "admin",
    "member",
    team.key,
  ]);
  assert.equal((await call(path + "/members/" + ids[6], "DELETE")).status, 200);
  assert.equal(await db.userRole.count({ where: { userId: ids[6]!, roleId: team.id } }), 0);
  assert.equal((await call(path + "/delete", "POST")).status, 200);
  process.stdout.write("Console users filters, totals, sorts and audit filters hold.\n");
} finally {
  await db.role.deleteMany({ where: { team: true, label: prefix } });
  await db.auditEvent.deleteMany({ where: { id: { in: eventIds } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.passkeyCredential.deleteMany({ where: { userId: { in: ids } } });
  await db.userRole.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
