import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import {
  RECENT_SIGN_IN_MS,
  sessionCookieName,
  sessionDigest,
  sessionToken,
} from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const config = readConfig({ ...process.env, DATABASE_URL: testDatabaseUrl().href });
const db = createDb(config.DATABASE_URL);
const api = createApp({ db, config });
const prefix = "group-" + randomUUID().slice(0, 8);
const ids: string[] = [];
const teams: string[] = [];

async function person(name: string, key: "member" | "admin") {
  const username = prefix + "-" + name;
  const person = await db.user.create({
    data: {
      username,
      email: username + "@example.test",
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { role: { connect: { key } } } },
    },
  });
  ids.push(person.id);
  return person.id;
}
async function signIn(userId: string, age = 0) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      strongVerified: true,
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - age),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return async (path: string, method = "GET", body?: object) =>
    api.request("/api/v1/" + path, {
      method,
      headers: {
        cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + token,
        origin: config.PUBLIC_ORIGIN,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
}
async function refused(response: Response, status: number, error: string) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}
try {
  for (const key of ["admin", "member"])
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const adminId = await person("admin", "admin");
  const admin = await signIn(adminId);
  const stale = await signIn(adminId, RECENT_SIGN_IN_MS + 60_000);
  const memberId = await person("member", "member");
  const outsider = await signIn(await person("outsider", "member"));
  const roles = "admin/roles";
  const created = await admin(roles, "POST", { name: prefix });
  assert.equal(created.status, 201);
  const team = (await created.json()) as { id: string; key: string };
  teams.push(team.id);
  const rolePath = roles + "/" + team.id;
  const membership = rolePath + "/members";
  for (const [actor, error] of [
    [outsider, "forbidden"],
    [stale, "recent_login_required"],
  ] as const) {
    await refused(await actor(rolePath, "PATCH", { name: prefix + "-changed" }), 403, error);
    await refused(await actor(membership, "POST", { userId: memberId }), 403, error);
    await refused(await actor(rolePath + "/delete", "POST"), 403, error);
  }
  assert.equal((await stale(rolePath)).status, 200);
  const group = await db.role.findUniqueOrThrow({
    where: { id: team.id },
    include: { users: true },
  });
  assert.equal(group.label, prefix);
  assert.equal(group.users.length, 0);
  assert.equal((await admin(membership, "POST", { userId: memberId })).status, 200);
  const member = await signIn(memberId);

  const app = await admin("admin/apps", "POST", {
    slug: prefix,
    name: prefix,
    category: "Test",
    type: "BOOKMARK",
    url: "https://example.org/",
    roles: [team.key],
    directoryRoles: [team.key],
  });
  assert.equal(app.status, 201);
  const { id } = (await app.json()) as { id: string };
  const appPath = "admin/apps/" + id;
  assert.equal((await admin(appPath + "/enable", "POST")).status, 200);
  const directoryEntry = async (actor: typeof member) => {
    const response = await actor("apps");
    assert.equal(response.status, 200);
    const apps = (await response.json()) as { id: string; links: { id: string }[] }[];
    return apps.find((item) => item.id === id);
  };
  assert.ok(await directoryEntry(member));
  assert.equal(await directoryEntry(outsider), undefined);
  const blocked = async () =>
    refused(await admin(rolePath + "/delete", "POST"), 409, "role_in_use");
  // Check each reference separately. Removing the last link rule would expose the link to every viewer.
  assert.equal((await admin(appPath, "PATCH", { roles: ["member"] })).status, 200);
  await blocked();
  assert.equal(await directoryEntry(outsider), undefined);
  const patched = await admin(appPath, "PATCH", { roles: [team.key], directoryRoles: ["member"] });
  assert.equal(patched.status, 200);
  assert.deepEqual(((await patched.json()) as { roles: string[] }).roles, [team.key]);
  await blocked();
  assert.equal(
    await db.applicationRole.count({ where: { applicationId: id, roleId: team.id } }),
    1,
  );
  const link = await admin(appPath + "/links", "POST", {
    label: "Restricted",
    url: "https://example.org/restricted",
    roles: [team.key],
  });
  assert.equal(link.status, 201);
  const linkId = ((await link.json()) as { id: string }).id;
  assert.equal((await admin(appPath, "PATCH", { roles: ["member"] })).status, 200);
  await blocked();
  assert.deepEqual(
    (await directoryEntry(member))?.links.map((l) => l.id),
    [linkId],
  );
  assert.deepEqual((await directoryEntry(outsider))?.links, []);
  assert.equal((await admin(membership + "/" + memberId, "DELETE")).status, 200);
  assert.equal((await member("apps")).status, 401);
  assert.deepEqual((await directoryEntry(await signIn(memberId)))?.links, []);
  assert.equal((await admin(appPath + "/links/" + linkId + "/delete", "POST")).status, 200);
  assert.equal((await admin(rolePath + "/delete", "POST")).status, 200);
  await refused(await admin(appPath, "PATCH", { roles: [team.key] }), 400, "unknown_role");
  process.stdout.write(
    "Team role writes require a recently verified administrator. Application, directory and link rules survive refused deletion.\n",
  );
} finally {
  await db.application.deleteMany({ where: { slug: prefix, ownerId: { in: ids } } });
  await db.role.deleteMany({ where: { id: { in: teams }, team: true } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
