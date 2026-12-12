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
const prefix = `links-${randomUUID().slice(0, 8)}`;
const labKey = `${prefix}-lab`;
const ownApp = randomUUID();
const otherApp = randomUUID();
const people: string[] = [];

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

type Link = { id: string; label: string; url: string; roles?: string[] };

try {
  await role("member");
  await role("admin");
  await role("website:member");
  await role(labKey);
  const owner = await person("owner", ["member"]);
  const stranger = await person("stranger", ["member"]);
  const labmate = await person("labmate", ["member", labKey]);
  const admin = await person("admin", ["admin"]);
  const outsider = await person("outsider", ["website:member"]);

  const call = (cookie: string, path: string, body?: unknown, method?: string) =>
    api.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;

  for (const [id, ownerId, slug] of [
    [ownApp, owner.id, `${prefix}-own`],
    [otherApp, stranger.id, `${prefix}-other`],
  ] as const)
    await db.application.create({
      data: {
        id,
        slug,
        name: slug,
        category: "內部服務",
        type: "BOOKMARK",
        url: "https://nas.example.org/",
        enabled: true,
        ownerId,
        roles: { create: { role: { connect: { key: "member" } } } },
        directoryRoles: { create: { role: { connect: { key: "member" } } } },
      },
    });
  const links = `/admin/apps/${ownApp}/links`;

  // Owners manage their own app's links; others get 404, non-members 403, no session 401.
  assert.equal((await call("", links)).status, 401);
  assert.equal((await call(outsider.cookie, links)).status, 403);
  assert.equal((await call(stranger.cookie, links)).status, 404);
  assert.equal(
    (await call(stranger.cookie, links, { label: "x", url: "10.0.0.1", roles: [] })).status,
    404,
  );
  assert.equal(
    (
      await call(owner.cookie, `/admin/apps/${otherApp}/links`, {
        label: "x",
        url: "10.0.0.1",
        roles: [],
      })
    ).status,
    404,
  );

  const lanResponse = await call(owner.cookie, links, {
    label: "區網",
    url: "10.20.1.20:5000",
    roles: [],
  });
  assert.equal(lanResponse.status, 201);
  const lan = (await lanResponse.json()) as Link;
  assert.equal(lan.url, "http://10.20.1.20:5000/");
  const hiddenResponse = await call(owner.cookie, links, {
    label: "管理介面",
    url: "https://admin.example.org/console",
    roles: [labKey],
  });
  assert.equal(hiddenResponse.status, 201);
  const hidden = (await hiddenResponse.json()) as Link;
  assert.deepEqual(hidden.roles, [labKey]);

  for (const [body, expected] of [
    [{ label: "x", url: "javascript:alert(1)", roles: [] }, "invalid_link_url"],
    [{ label: "x", url: "http://example.org/", roles: [] }, "invalid_link_url"],
    [{ label: "x", url: "https://example.org/", roles: ["no-such-role"] }, "unknown_role"],
  ] as const)
    assert.equal(await error(await call(owner.cookie, links, body)), expected);

  // The directory shows a member only the links meant for them, never the roles.
  const directory = async (cookie: string) => {
    const apps = (await (await call(cookie, "/apps")).json()) as { id: string; links: Link[] }[];
    return apps.find((app) => app.id === ownApp)?.links;
  };
  assert.deepEqual(await directory(stranger.cookie), [
    { id: lan.id, label: "區網", url: "http://10.20.1.20:5000/", iconId: null, iconGlyph: null },
  ]);
  assert.deepEqual(
    (await directory(labmate.cookie))?.map((link) => link.id),
    [lan.id, hidden.id],
  );
  assert.equal(await directory(admin.cookie), undefined, "admins see the app only by its roles");

  // Edit, reorder, delete.
  const patched = await call(
    owner.cookie,
    `${links}/${hidden.id}`,
    { label: "外部網址", roles: [] },
    "PATCH",
  );
  assert.equal(patched.status, 200);
  assert.deepEqual(((await patched.json()) as Link).roles, []);
  assert.equal(
    (await call(stranger.cookie, `${links}/${hidden.id}`, { label: "x" }, "PATCH")).status,
    404,
  );
  assert.equal(
    await error(await call(owner.cookie, `${links}/order`, { ids: [hidden.id] }, "PUT")),
    "link_order_mismatch",
  );
  const reordered = await call(owner.cookie, `${links}/order`, { ids: [hidden.id, lan.id] }, "PUT");
  assert.equal(reordered.status, 200);
  assert.deepEqual(
    ((await reordered.json()) as Link[]).map((link) => link.id),
    [hidden.id, lan.id],
  );
  assert.deepEqual(
    (await directory(stranger.cookie))?.map((link) => link.label),
    ["外部網址", "區網"],
  );

  // Admins manage every app's links, and the admin view carries them.
  const adminList = (await (await call(admin.cookie, "/admin/apps")).json()) as {
    id: string;
    links: Link[];
  }[];
  assert.equal(adminList.find((app) => app.id === ownApp)?.links.length, 2);
  for (let index = 0; index < 8; index++)
    assert.equal(
      (
        await call(admin.cookie, links, {
          label: `#${index}`,
          url: `10.20.1.${index + 30}`,
          roles: [],
        })
      ).status,
      201,
    );
  assert.equal(
    await error(
      await call(owner.cookie, links, { label: "too many", url: "10.20.1.99", roles: [] }),
    ),
    "too_many_links",
  );

  assert.equal((await call(stranger.cookie, `${links}/${lan.id}/delete`, {})).status, 404);
  assert.equal(
    (await call(owner.cookie, `/admin/apps/${otherApp}/links/${lan.id}/delete`, {})).status,
    404,
  );
  assert.equal((await call(owner.cookie, `${links}/${lan.id}/delete`, {})).status, 200);
  assert.equal((await call(owner.cookie, `${links}/${lan.id}/delete`, {})).status, 404);
  assert.ok(
    await db.auditEvent.findFirst({
      where: { actorId: owner.id, targetId: ownApp, action: "application.link.delete" },
    }),
  );

  // Links go with their app.
  await db.application.delete({ where: { id: ownApp } });
  assert.equal(await db.applicationLink.count({ where: { applicationId: ownApp } }), 0);

  console.log(
    "Application links: owner/admin management, 404 for others, URL and role checks, per-link visibility, order, limit, cascade passed.",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.application.deleteMany({ where: { id: { in: [ownApp, otherApp] } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.role.deleteMany({ where: { key: labKey } });
  await db.$disconnect();
}
