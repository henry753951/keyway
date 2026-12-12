import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config });
const prefix = `page-${randomUUID().slice(0, 8)}`;
const ids = Array.from({ length: 54 }, () => randomUUID());
const adminToken = sessionToken();
const memberToken = sessionToken();

function list(token?: string, query?: string, before?: string) {
  const params = new URLSearchParams();
  if (query) params.set("query", query);
  if (before) params.set("before", before);
  return api.request(`/api/v1/admin/users?${params}`, {
    headers: token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {},
  });
}

try {
  const adminRole = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "admin" },
  });
  const memberRole = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "member" },
  });
  await db.user.createMany({
    data: ids.map((id, index) => ({
      id,
      username: `${prefix}-${index}`,
      email: `${prefix}-${index}@example.test`,
      displayName: `${prefix} Person ${index}`,
      status: "ACTIVE",
      activatedAt: new Date(),
      createdAt: new Date("2099-01-01T00:00:00.000Z"),
    })),
  });
  await db.userRole.createMany({
    data: ids.map((userId, index) => ({
      userId,
      roleId: index === 0 ? adminRole.id : memberRole.id,
    })),
  });
  await db.session.createMany({
    data: [
      {
        userId: ids[0]!,
        tokenHash: sessionDigest(adminToken),
        authMethod: "INVITE",
        expiresAt: new Date(Date.now() + 600_000),
      },
      {
        userId: ids[1]!,
        tokenHash: sessionDigest(memberToken),
        authMethod: "INVITE",
        expiresAt: new Date(Date.now() + 600_000),
      },
    ],
  });

  assert.equal((await list()).status, 401);
  assert.equal((await list(memberToken)).status, 403);
  assert.equal((await list(adminToken, undefined, randomUUID())).status, 400);
  const firstResponse = await list(adminToken, prefix);
  assert.equal(firstResponse.status, 200);
  assert.equal(firstResponse.headers.get("cache-control"), "private, no-store");
  const first = (await firstResponse.json()) as {
    items: { id: string }[];
    nextCursor: string | null;
  };
  assert.equal(first.items.length, 50);
  assert.equal(first.nextCursor, first.items[49]?.id);
  const secondResponse = await list(adminToken, prefix, first.nextCursor ?? undefined);
  assert.equal(secondResponse.status, 200);
  const second = (await secondResponse.json()) as typeof first;
  assert.equal(second.items.length, 4);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    [...first.items, ...second.items].map((user) => user.id),
    [...ids].sort().reverse(),
  );
  const matched = (await (
    await list(adminToken, `${prefix}-53@EXAMPLE.TEST`)
  ).json()) as typeof first;
  assert.deepEqual(
    matched.items.map((user) => user.id),
    [ids[53]],
  );
  process.stdout.write(
    "Admin users search and cursor pagination cover all 54 accounts without role bypass.\n",
  );
} finally {
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.userRole.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
