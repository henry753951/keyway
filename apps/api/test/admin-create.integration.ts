import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
for (const key of ["admin", "member"])
  await db.role.upsert({
    where: { key },
    update: {},
    create: { key, label: key },
  });
const admin = await db.user.create({
  data: {
    username: `create-test-admin-${suffix}`,
    email: `create-test-admin-${suffix}@example.test`,
    displayName: "Create Test Admin",
    status: "ACTIVE",
    activatedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});
const token = sessionToken();
await db.session.create({
  data: {
    userId: admin.id,
    tokenHash: sessionDigest(token),
    strongVerified: true,
    authMethod: "PASSKEY",
    expiresAt: new Date(Date.now() + 600_000),
  },
});
const api = createApp({
  db,
  config,
});

function post(path: string, body: object) {
  return api.request(path, {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const username = `create-test-${suffix}`;
const slug = `create-test-${suffix}`;
try {
  const users = await Promise.all([
    post("/api/v1/admin/users", {
      username,
      email: `${username}@example.test`,
      displayName: "Create Test Member",
      roles: ["member"],
    }),
    post("/api/v1/admin/users", {
      username,
      email: `${username}@example.test`,
      displayName: "Create Test Member",
      roles: ["member"],
    }),
  ]);
  assert.deepEqual(users.map((response) => response.status).sort(), [201, 409]);
  assert.equal(await db.user.count({ where: { username } }), 1);
  const created = await users.find((response) => response.status === 201)!.json();
  // The create response carries the one-time invite link; the database keeps only its hash.
  const link = new URL(created.inviteLink.url);
  assert.equal(link.origin, config.PUBLIC_ORIGIN);
  const inviteToken = link.pathname.replace(/^\/invite\//, "");
  const lookUp = (value: string) => api.request(`/api/v1/invite/${value}`);
  const opened = await lookUp(inviteToken);
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).purpose, "ACTIVATE");
  assert.equal(
    await db.userInvite.count({ where: { userId: created.id, tokenHash: inviteToken } }),
    0,
    "the raw token is never stored",
  );
  // Issuing again revokes the first link.
  const reissued = await post(`/api/v1/admin/users/${created.id}/invite-link`, {});
  assert.equal(reissued.status, 200);
  const second = new URL((await reissued.json()).url).pathname.replace(/^\/invite\//, "");
  assert.equal((await lookUp(inviteToken)).status, 404);
  assert.equal((await lookUp(second)).status, 200);
  assert.equal((await lookUp("not-a-token")).status, 404);
  const changeStatus = (status: string) =>
    api.request(`/api/v1/admin/users/${created.id}`, {
      method: "PATCH",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ status }),
    });
  assert.equal((await changeStatus("DISABLED")).status, 200);
  // A disabled account's link stops working and no new one can be issued.
  assert.equal((await lookUp(second)).status, 404);
  assert.equal((await post(`/api/v1/admin/users/${created.id}/invite-link`, {})).status, 400);
  assert.equal((await changeStatus("ACTIVE")).status, 400);
  assert.equal((await changeStatus("PENDING")).status, 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: created.id } })).activatedAt, null);
  const revoke = await api.request(`/api/v1/admin/users/${created.id}/invite-link`, {
    method: "DELETE",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
    },
  });
  assert.equal(revoke.status, 200);
  assert.equal(
    await db.userInvite.count({ where: { userId: created.id, consumedAt: null, revokedAt: null } }),
    0,
  );
  const another = await post("/api/v1/admin/users", {
    username: username + "-f",
    email: `${username}-f@example.test`,
    displayName: "Second Member",
    roles: ["member"],
  });
  assert.equal(another.status, 201);
  assert.equal(await db.user.count({ where: { username: username + "-f", status: "PENDING" } }), 1);
  assert.equal(
    await db.auditEvent.count({ where: { actorId: admin.id, action: "user.create" } }),
    2,
  );
  for (const response of users)
    assert.equal(response.headers.get("cache-control"), "private, no-store");

  const applications = await Promise.all([
    post("/api/v1/admin/apps", {
      slug,
      name: "Create Test App",
      category: "Test",
      type: "BOOKMARK",
      url: "https://example.test/",
      roles: ["member"],
    }),
    post("/api/v1/admin/apps", {
      slug,
      name: "Create Test App",
      category: "Test",
      type: "BOOKMARK",
      url: "https://example.test/",
      roles: ["member"],
    }),
  ]);
  assert.deepEqual(applications.map((response) => response.status).sort(), [201, 409]);
  assert.equal(await db.application.count({ where: { slug } }), 1);
  assert.equal(
    await db.auditEvent.count({ where: { actorId: admin.id, action: "application.create" } }),
    1,
  );
  process.stdout.write("Concurrent admin creates return 201/409 without duplicate rows.\n");
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: admin.id } });
  await db.application.deleteMany({ where: { slug } });
  await db.user.deleteMany({ where: { username: { in: [username, username + "-f"] } } });
  await db.user.delete({ where: { id: admin.id } });
  await db.$disconnect();
}
