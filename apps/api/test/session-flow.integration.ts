import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { sessionSchema } from "../src/http/contracts.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const app = createApp({ db, config });
const suffix = randomUUID().slice(0, 8);
const userIds: string[] = [];

async function account(label: string) {
  const user = await db.user.create({
    data: {
      username: `session-${label}-${suffix}`,
      email: `session-${label}-${suffix}@example.test`,
      displayName: `Session ${label}`,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  userIds.push(user.id);
  return user;
}

async function login(userId: string) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { token, session };
}

function cookie(token: string) {
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

try {
  const owner = await account("owner");
  const other = await account("other");
  const current = await login(owner.id);
  const secondary = await login(owner.id);
  const foreign = await login(other.id);

  assert.equal((await app.request("/api/v1/me/sessions")).status, 401);
  const list = await app.request("/api/v1/me/sessions", {
    headers: { cookie: cookie(current.token) },
  });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "private, no-store");
  const rows = sessionSchema.array().parse(await list.json());
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => [row.id, row.current]).sort(),
    [
      [current.session.id, true],
      [secondary.session.id, false],
    ].sort(),
  );
  assert.ok(!JSON.stringify(rows).includes(current.token));
  assert.ok(!JSON.stringify(rows).includes(foreign.session.id));

  const revoke = (id: string) =>
    app.request(`/api/v1/me/sessions/${id}/revoke`, {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN, cookie: cookie(current.token) },
    });
  assert.equal((await revoke(foreign.session.id)).status, 404);
  assert.equal((await revoke(secondary.session.id)).status, 200);
  assert.equal((await revoke(secondary.session.id)).status, 404);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "session.revoke", targetId: secondary.session.id, actorId: owner.id },
    }),
    1,
  );
  const remaining = await app.request("/api/v1/me/sessions", {
    headers: { cookie: cookie(current.token) },
  });
  assert.equal(sessionSchema.array().parse(await remaining.json()).length, 1);
  const selfRevoke = await revoke(current.session.id);
  assert.equal(selfRevoke.status, 200);
  assert.match(selfRevoke.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.equal(
    (await app.request("/api/v1/me/sessions", { headers: { cookie: cookie(current.token) } }))
      .status,
    401,
  );
  const allCurrent = await login(owner.id);
  const allOther = await login(owner.id);
  const revokeAllPath = "/api/v1/me/sessions/revoke-all";
  assert.equal(
    (
      await app.request(revokeAllPath, {
        method: "POST",
        headers: { cookie: cookie(allCurrent.token), origin: "https://untrusted.example" },
      })
    ).status,
    403,
  );
  const allRevoke = await app.request(revokeAllPath, {
    method: "POST",
    headers: { cookie: cookie(allCurrent.token), origin: config.PUBLIC_ORIGIN },
  });
  assert.equal(allRevoke.status, 200);
  assert.match(allRevoke.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.equal(
    await db.session.count({
      where: { id: { in: [allCurrent.session.id, allOther.session.id] }, revokedAt: null },
    }),
    0,
  );
  assert.equal(
    (await app.request("/api/v1/me/sessions", { headers: { cookie: cookie(allOther.token) } }))
      .status,
    401,
  );
  assert.equal(
    (await app.request("/api/v1/me/sessions", { headers: { cookie: cookie(foreign.token) } }))
      .status,
    200,
  );
  assert.equal(
    await db.auditEvent.count({
      where: { action: "session.revoke_all", actorId: owner.id, targetId: owner.id },
    }),
    1,
  );
  process.stdout.write(
    "Session ownership, individual/all revocation, audit, and logout verified.\n",
  );
} finally {
  await db.auditEvent.deleteMany({
    where: { actorId: { in: userIds }, action: { in: ["session.revoke", "session.revoke_all"] } },
  });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
}
