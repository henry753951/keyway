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
const userIds: string[] = [];
const eventIds = Array.from({ length: 53 }, () => randomUUID());
const api = createApp({ db, config });

async function account(role: "admin" | "member") {
  await db.role.upsert({ where: { key: role }, update: {}, create: { key: role, label: role } });
  const user = await db.user.create({
    data: {
      username: `audit-${role}-${suffix}`,
      email: `audit-${role}-${suffix}@example.test`,
      displayName: `Audit ${role}`,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: [{ role: { connect: { key: role } } }] },
    },
  });
  userIds.push(user.id);
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}

function get(before?: string, token?: string) {
  const path = before
    ? `/api/v1/admin/audit?before=${encodeURIComponent(before)}`
    : "/api/v1/admin/audit";
  return api.request(path, {
    headers: token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {},
  });
}

try {
  const adminToken = await account("admin");
  const memberToken = await account("member");
  await db.auditEvent.createMany({
    data: eventIds.map((id, index) => ({
      id,
      actorId: index === 0 ? userIds[0]! : null,
      action: "audit.pagination.test",
      targetType: "test",
      outcome: "success",
      createdAt: new Date("2099-01-01T00:00:00.000Z"),
    })),
  });

  assert.equal((await get()).status, 401);
  assert.equal((await get(undefined, memberToken)).status, 403);
  assert.equal((await get("invalid", adminToken)).status, 400);
  assert.equal((await get(randomUUID(), adminToken)).status, 400);

  const firstResponse = await get(undefined, adminToken);
  assert.equal(firstResponse.status, 200);
  assert.equal(firstResponse.headers.get("cache-control"), "private, no-store");
  const first: { id: string; actorId: string | null; actorName: string | null }[] =
    await firstResponse.json();
  assert.equal(first.length, 51);
  const secondResponse = await get(first[49]?.id, adminToken);
  assert.equal(secondResponse.status, 200);
  const second: { id: string; actorId: string | null; actorName: string | null }[] =
    await secondResponse.json();
  const namedEvent = [...first, ...second].find((event) => event.id === eventIds[0]);
  assert.equal(namedEvent?.actorId, userIds[0]);
  assert.equal(namedEvent?.actorName, "Audit admin");
  assert.deepEqual(
    [...first.slice(0, 50), ...second].map((row) => row.id),
    [...eventIds].sort().reverse(),
  );
  process.stdout.write("Audit cursor returns older events without duplicates or role bypass.\n");
} finally {
  await db.auditEvent.deleteMany({ where: { id: { in: eventIds } } });
  await db.session.deleteMany({ where: { userId: { in: userIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
}
