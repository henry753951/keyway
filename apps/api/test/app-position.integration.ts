import { testDatabaseUrl } from "./test-database.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const config = readConfig({ ...process.env, DATABASE_URL: testDatabaseUrl().href });
const db = createDb(config.DATABASE_URL);
const api = createApp({ db, config });
const prefix = `position-${randomUUID().slice(0, 8)}`;
// A category of its own, so other tests' apps never share the section.
const category = `${prefix}-類別`;
const people: string[] = [];
const apps: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[]) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: `${prefix}-${name}`,
      email: `${prefix}-${name}@example.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "PASSKEY",
          strongVerified: true,
          verifiedAt: new Date(),
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  people.push(user.id);
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

async function entry(name: string, ownerId: string | null, sortOrder = 0, inCategory = category) {
  const id = randomUUID();
  apps.push(id);
  await db.application.create({
    data: {
      id,
      slug: `${prefix}-${name.toLowerCase()}`,
      name,
      category: inCategory,
      type: "BOOKMARK",
      url: `https://${name.toLowerCase()}.example.org/`,
      enabled: true,
      listed: true,
      sortOrder,
      ownerId,
      directoryRoles: { create: { role: { connect: { key: "member" } } } },
    },
  });
  return id;
}

/**
 * 位置 (2026-12-04): placing an app renumbers its whole section 10, 20, 30… in one transaction,
 * so the chosen place holds even when every app had the same sortOrder (name order no longer
 * decides). Only whoever manages the app may place it; others' apps only change order.
 */
try {
  await role("member");
  await role("admin");
  const owner = await person("owner", ["member"]);
  const other = await person("other", ["member"]);
  // Same sortOrder everywhere: names alone would put Alpha, Beta, Gamma, Zulu.
  const alpha = await entry("Alpha", other.id);
  const beta = await entry("Beta", null);
  const gamma = await entry("Gamma", other.id);
  const zulu = await entry("Zulu", owner.id);
  // Another section (no public category, a member's): never touched by this one.
  const elsewhere = await entry("Elsewhere", other.id, 7, "未分類");

  const place = (cookie: string, id: string, after: string | null) =>
    api.request(`/api/v1/admin/apps/${id}/position`, {
      method: "PUT",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        "content-type": "application/json",
      },
      body: JSON.stringify({ after }),
    });
  const order = async () =>
    (
      await db.application.findMany({
        where: { category },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { name: true, sortOrder: true },
      })
    ).map((app) => `${app.name}:${app.sortOrder}`);

  // Zulu right after Alpha, although its name sorts last.
  assert.equal((await place(owner.cookie, zulu, alpha)).status, 200);
  assert.deepEqual(await order(), ["Alpha:10", "Zulu:20", "Beta:30", "Gamma:40"]);
  // First.
  assert.equal((await place(owner.cookie, zulu, null)).status, 200);
  assert.deepEqual(await order(), ["Zulu:10", "Alpha:20", "Beta:30", "Gamma:40"]);
  // Last: after the last one.
  assert.equal((await place(owner.cookie, zulu, gamma)).status, 200);
  assert.deepEqual(await order(), ["Alpha:10", "Beta:20", "Gamma:30", "Zulu:40"]);

  // Not in the section, or not an app at all: nothing changes.
  assert.equal((await place(owner.cookie, zulu, elsewhere)).status, 400);
  assert.equal((await place(owner.cookie, zulu, randomUUID())).status, 400);
  assert.deepEqual(await order(), ["Alpha:10", "Beta:20", "Gamma:30", "Zulu:40"]);
  assert.equal((await db.application.findUniqueOrThrow({ where: { id: elsewhere } })).sortOrder, 7);
  // Someone who does not manage the app may not place it (it looks like it does not exist).
  assert.equal((await place(other.cookie, zulu, null)).status, 404);
  assert.equal((await place(owner.cookie, beta, null)).status, 404);
  assert.ok(
    await db.auditEvent.findFirst({
      where: { actorId: owner.id, targetId: zulu, action: "application.update" },
    }),
  );
  console.log("app position: ok");
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.application.deleteMany({ where: { id: { in: apps } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
