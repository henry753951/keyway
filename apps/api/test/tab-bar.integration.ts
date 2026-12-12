import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// The phone tab bar: stored per person and context, carried by GET /me, and checked on the server
// (four different allowed tabs, or none; the console's only for administrators).
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Tab bar database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config, mailer: null });
const hour = 3_600_000;

async function person(name: string, roles: string[] = ["member"]) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@keyway.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + hour),
    },
  });
  return { ...user, token };
}

const call = async (
  path: string,
  { token, method = "GET", body }: { token?: string; method?: string; body?: unknown } = {},
) => {
  const response = await api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      ...(token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: (await response.json()) as Record<string, any> };
};

const save = (token: string, body: unknown) => call("/me/tab-bar", { token, method: "PUT", body });

const workspaceChoice = ["/notifications", "/", "/announcements", "/account"];

try {
  const admin = await person("tab-admin", ["admin", "member"]);
  const member = await person("tab-member");

  // Nothing chosen yet: the default order, carried by /me from the first frame.
  const fresh = await call("/me", { token: member.token });
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.json.tabBar, { workspace: [], console: [] });

  // A member saves four workspace tabs; /me returns them, in order.
  const saved = await save(member.token, { context: "workspace", tabs: workspaceChoice });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.workspace, workspaceChoice);
  const again = await call("/me", { token: member.token });
  assert.deepEqual(again.json.tabBar.workspace, workspaceChoice);
  assert.deepEqual(again.json.tabBar.console, []);

  // Not four, repeats, pages that are not tabs, or another context's pages: refused.
  const refused = [
    { context: "workspace", tabs: ["/notifications", "/"] },
    { context: "workspace", tabs: ["/notifications", "/", "/announcements", "/announcements"] },
    { context: "workspace", tabs: ["/security", "/", "/notifications", "/announcements"] },
    { context: "workspace", tabs: ["/admin", "/", "/notifications", "/announcements"] },
    { context: "workspace", tabs: ["/nope", "/", "/notifications", "/announcements"] },
    { context: "other", tabs: [] },
  ];
  for (const body of refused) {
    const response = await save(member.token, body);
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  // The stored choice did not change.
  assert.deepEqual(
    (await call("/me", { token: member.token })).json.tabBar.workspace,
    workspaceChoice,
  );

  // 管理主控台's bar is for administrators only: the server refuses it to a member.
  const consoleTabs = ["/admin", "/", "/admin/users", "/admin/apps"];
  assert.equal((await save(member.token, { context: "console", tabs: consoleTabs })).status, 403);
  assert.equal((await call("/me", { token: member.token })).json.tabBar.console.length, 0);

  // An administrator may save both; then none returns to the default order.
  const adminConsole = await save(admin.token, { context: "console", tabs: consoleTabs });
  assert.equal(adminConsole.status, 200);
  assert.deepEqual(adminConsole.json.console, consoleTabs);
  const reset = await save(admin.token, { context: "workspace", tabs: [] });
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.json.workspace, []);
  assert.deepEqual((await call("/me", { token: admin.token })).json.tabBar.console, consoleTabs);

  // A stored choice that is no longer valid (a page that stopped being a tab) reads as the default.
  await db.user.update({
    where: { id: member.id },
    data: { workspaceTabs: ["/notifications", "/", "/announcements", "/gone"] },
  });
  assert.deepEqual((await call("/me", { token: member.token })).json.tabBar.workspace, []);

  // Unauthenticated: nothing.
  assert.equal(
    (await call("/me/tab-bar", { method: "PUT", body: { context: "workspace", tabs: [] } })).status,
    401,
  );

  console.log("tab bar passed");
} finally {
  await db.$disconnect();
}
