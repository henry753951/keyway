import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
assert.equal(
  await db.user.count(),
  0,
  "Admin integration requires an empty isolated user database",
);
const username = `operator-test-${randomUUID().slice(0, 8)}`;
const email = `${username}@example.test`;
// `second` names another account, so the second administrator and the bootstrap race differ.
const args = (add: boolean, second = false) => [
  "apps/api/src/scripts/bootstrap.ts",
  ...(add ? ["--add-admin"] : []),
  second ? username + "-site" : username,
  second ? username + "-site@example.test" : email,
  "Operator Test",
];
const command = (add: boolean, second = false) =>
  spawnSync(process.execPath, args(add, second), {
    env: { ...process.env, DATABASE_URL: url.href },
    encoding: "utf8",
  });

async function cleanupUsers() {
  const users = await db.user.findMany({
    where: { username: { in: [username, username + "-site"] } },
  });
  for (const user of users) {
    await db.auditEvent.deleteMany({ where: { targetId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
}

try {
  const created = command(true);
  assert.equal(created.status, 0, created.stderr);
  const user = await db.user.findUniqueOrThrow({
    where: { username },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(user.status, "PENDING");
  assert.equal(user.activatedAt, null);
  assert.deepEqual(
    user.roles.map((row) => row.role.key),
    ["admin"],
  );
  assert.equal(command(false).status, 1);
  assert.equal(command(true).status, 1);
  assert.equal(await db.user.count({ where: { username } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "operator.admin.create", targetId: user.id },
    }),
    1,
  );
  const second = command(true, true);
  assert.equal(second.status, 0, second.stderr);
  const siteUser = await db.user.findUniqueOrThrow({
    where: { username: username + "-site" },
    include: { roles: { include: { role: true } } },
  });
  assert.deepEqual(siteUser.roles.map((r) => r.role.key).sort(), ["admin"]);
  assert.match(second.stdout, /\/invite\/[A-Za-z0-9_-]{43}\n/, "prints the invite link");
  assert.equal(await db.userInvite.count({ where: { userId: siteUser.id } }), 1);
  assert.equal(siteUser.status, "PENDING");
  assert.equal(siteUser.activatedAt, null);

  const config = readConfig({
    DATABASE_URL: url.href,
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "admin-flow-test-otp-secret-at-least-32-characters",
  });
  const app = createApp({ db, config });
  await db.user.update({
    where: { id: user.id },
    data: { status: "ACTIVE", activatedAt: new Date() },
  });
  const signedIn = async (userId: string) => {
    const token = sessionToken();
    await db.session.create({
      data: {
        userId,
        tokenHash: sessionDigest(token),
        strongVerified: true,
        authMethod: "PASSKEY",
        verifiedAt: new Date(),
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  };
  const cookie = await signedIn(user.id);
  const update = (id: string, input: object, sessionCookie = cookie) =>
    app.request(`/api/v1/admin/users/${id}`, {
      method: "PATCH",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: sessionCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    });
  // PENDING is not an allowed admin update. A pending administrator is not an
  // active fallback when disabling or removing the last active administrator.
  assert.equal((await update(user.id, { status: "PENDING" })).status, 400);
  for (const input of [{ status: "DISABLED" }, { roles: ["member"], expectedRoles: ["admin"] }]) {
    const blocked = await update(user.id, input);
    assert.equal(blocked.status, 409);
    assert.deepEqual(await blocked.json(), { error: "last_admin" });
  }
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status, "ACTIVE");
  assert.equal((await update(siteUser.id, { status: "ACTIVE" })).status, 400);
  await db.user.update({ where: { id: siteUser.id }, data: { activatedAt: new Date() } });
  assert.equal((await update(siteUser.id, { status: "ACTIVE" })).status, 200);
  const otherCookie = await signedIn(siteUser.id);
  assert.equal((await update(user.id, { status: "DISABLED" })).status, 200);
  assert.equal((await app.request("/api/v1/me", { headers: { cookie } })).status, 401);
  assert.equal((await update(user.id, { status: "ACTIVE" }, otherCookie)).status, 200);
  assert.equal(
    await db.auditEvent.count({
      where: {
        action: "user.update",
        outcome: "success",
        targetId: { in: [user.id, siteUser.id] },
      },
    }),
    3,
  );
  // An editor based on the old grants must not restore a role removed by another admin.
  assert.equal(
    (await update(user.id, { roles: ["member"], expectedRoles: ["admin"] }, otherCookie)).status,
    200,
  );
  const auditCount = await db.auditEvent.count({
    where: { targetId: user.id, action: "user.update" },
  });
  const stale = await update(
    user.id,
    { roles: ["admin", "member"], expectedRoles: ["admin"] },
    otherCookie,
  );
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: "concurrent_change" });
  assert.deepEqual(
    (
      await db.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { roles: { include: { role: true } } },
      })
    ).roles.map((row) => row.role.key),
    ["member"],
  );
  assert.equal(
    await db.auditEvent.count({ where: { targetId: user.id, action: "user.update" } }),
    auditCount,
  );
  // Order does not change the expected role set; keep the final active admin's guard.
  assert.equal(
    (
      await update(
        siteUser.id,
        { roles: ["admin", "member"], expectedRoles: ["admin"] },
        otherCookie,
      )
    ).status,
    200,
  );
  const freshAdminCookie = await signedIn(siteUser.id);
  const lastAdmin = await update(
    siteUser.id,
    { roles: ["member"], expectedRoles: ["member", "admin"] },
    freshAdminCookie,
  );
  assert.equal(lastAdmin.status, 409);
  assert.deepEqual(await lastAdmin.json(), { error: "last_admin" });
  const concurrentRoles = await Promise.all([
    update(user.id, { roles: ["member", "admin"], expectedRoles: ["member"] }, freshAdminCookie),
    update(user.id, { roles: ["admin"], expectedRoles: ["member"] }, freshAdminCookie),
  ]);
  assert.deepEqual(concurrentRoles.map((response) => response.status).sort(), [200, 409]);
  assert.equal(
    await db.auditEvent.count({ where: { targetId: user.id, action: "user.update" } }),
    auditCount + 1,
  );
  await cleanupUsers();

  // Both real CLI processes must read an empty User table before either writes.
  // Holding Role blocks their next statement, making the race reproducible.
  const blocker = new pg.Client({ connectionString: url.href });
  const runs: Promise<{ status: number | null; stderr: string }>[] = [];
  let outcomes: { status: number | null; stderr: string }[] = [];
  await blocker.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query('LOCK TABLE "Role" IN ACCESS EXCLUSIVE MODE');
    for (const other of [false, true]) {
      runs.push(
        new Promise((resolve) => {
          let stderr = "";
          const child = spawn(process.execPath, args(false, other), {
            env: { ...process.env, DATABASE_URL: url.href },
            stdio: ["ignore", "ignore", "pipe"],
            timeout: 15_000,
          });
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString();
          });
          child.on("error", () => resolve({ status: null, stderr: "CLI could not start" }));
          child.on("close", (status) => resolve({ status, stderr }));
        }),
      );
    }
    const deadline = Date.now() + 3000;
    let waiting = 0;
    while (Date.now() < deadline && waiting !== 2) {
      // Observe outside the lock transaction so PostgreSQL's statistics snapshot refreshes.
      const result = await db.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
        AND state = 'active' AND wait_event_type = 'Lock' AND query LIKE '%Role%'`;
      waiting = Number(result[0]?.count);
      if (waiting !== 2) await setTimeout(20);
    }
    assert.equal(waiting, 2, "both commands must reach the empty-database write race");
  } finally {
    await blocker.query("ROLLBACK");
    await blocker.end();
    outcomes = await Promise.all(runs);
  }
  assert.equal(
    outcomes.filter((result) => result.status === 0).length,
    1,
    JSON.stringify(outcomes),
  );
  assert.equal(
    outcomes.filter((result) => result.status === 1).length,
    1,
    JSON.stringify(outcomes),
  );
  const rejected = outcomes.find((result) => result.status === 1);
  assert.ok(rejected);
  assert.match(rejected.stderr, /P2034|TransactionWriteConflict|could not serialize/);
  assert.equal(await db.user.count(), 1, "only one initial administrator may be created");
  assert.equal(await db.auditEvent.count({ where: { action: "bootstrap.admin" } }), 1);
  assert.equal(await db.auditEvent.count({ where: { action: "operator.admin.create" } }), 0);
  process.stdout.write(
    "Admin creation, verification gate, last-admin transitions, session revocation, audit and concurrent bootstrap verified.\n",
  );
} finally {
  await cleanupUsers();
  await db.$disconnect();
}
