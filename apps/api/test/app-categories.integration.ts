import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run against the dedicated local/CI test database, never the application database.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const config = readConfig(process.env);
const api = createApp({ db, config });
const prefix = `categories-${randomUUID().slice(0, 8)}`;
const people: string[] = [];
const apps: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[]) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: `${prefix}-${name}`,
      email: `${prefix}-${name}@lab.example`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "INVITE",
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  people.push(user.id);
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

async function application(category: string, options: { ownerId?: string; listed?: boolean }) {
  const id = randomUUID();
  apps.push(id);
  await db.application.create({
    data: {
      id,
      slug: `${prefix}-${apps.length}`,
      name: category,
      category,
      type: "BOOKMARK",
      url: "https://example.org/",
      enabled: true,
      listed: options.listed ?? true,
      ownerId: options.ownerId ?? null,
      roles: { create: { role: { connect: { key: "member" } } } },
      directoryRoles: { create: { role: { connect: { key: "member" } } } },
    },
  });
}

try {
  await role("member");
  await role("admin");
  await role("website:member");
  const owner = await person("owner", ["member"]);
  const stranger = await person("stranger", ["member"]);
  const admin = await person("admin", ["admin"]);
  const outsider = await person("outsider", ["website:member"]);
  const visible = `${prefix}-listed`;
  const ownDraft = `${prefix}-own-draft`;
  const otherDraft = `${prefix}-other-draft`;
  await application(visible, {});
  await application(ownDraft, { ownerId: owner.id, listed: false });
  await application(otherDraft, { ownerId: stranger.id, listed: false });

  const categories = async (cookie: string) => {
    const response = await api.request("/api/v1/admin/app-categories", {
      headers: { cookie, origin: config.PUBLIC_ORIGIN },
    });
    return {
      status: response.status,
      list: response.ok ? ((await response.json()) as { categories: string[] }).categories : [],
    };
  };

  assert.equal((await categories("")).status, 401);
  assert.equal((await categories(outsider.cookie)).status, 403);

  // A member sees what the directory shows plus their own drafts, never others' drafts.
  const mine = await categories(owner.cookie);
  assert.equal(mine.status, 200);
  assert.equal(mine.list.at(-1), "未分類");
  assert.deepEqual(
    mine.list.slice(0, -1),
    mine.list.slice(0, -1).sort((a, b) => a.localeCompare(b, "zh-Hant")),
  );
  assert.ok(mine.list.includes(visible));
  assert.ok(mine.list.includes(ownDraft));
  assert.ok(!mine.list.includes(otherDraft));
  assert.equal(new Set(mine.list).size, mine.list.length);

  // Administrators get every category in use.
  const all = await categories(admin.cookie);
  assert.equal(all.list.at(-1), "未分類");
  for (const category of [visible, ownDraft, otherDraft]) assert.ok(all.list.includes(category));

  // The route overview no longer carries its own copy of the list.
  const overview = await api.request("/api/v1/admin/app-routes", {
    headers: { cookie: admin.cookie, origin: config.PUBLIC_ORIGIN },
  });
  assert.equal(overview.status, 200);
  assert.ok(!("categories" in ((await overview.json()) as object)));

  console.log(
    "App categories: one shared list, sorted with 未分類 last, members limited to visible and own apps passed.",
  );
} finally {
  await db.application.deleteMany({ where: { id: { in: apps } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
