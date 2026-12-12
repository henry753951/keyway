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
const prefix = `owner-${randomUUID().slice(0, 8)}`;
const appId = randomUUID();
const routeAppId = randomUUID();
const ssoAppId = randomUUID();
const routeId = randomUUID();
const people: string[] = [];
const roles: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      strongVerified: true,
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return sessionCookieName(config.PUBLIC_ORIGIN) + "=" + token;
}
async function person(name: string, roleKeys: string[]) {
  const user = await db.user.create({
    data: {
      username: `${prefix}-${name}`,
      email: `${prefix}-${name}@example.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  people.push(user.id);
  return { id: user.id, cookie: await signIn(user.id) };
}

try {
  await role("member");
  await role("admin");
  await role("external");
  const owner = await person("owner", ["member"]);
  const next = await person("next", ["member"]);
  const outsider = await person("outsider", ["external"]);
  const admin = await person("admin", ["admin"]);

  const patch = (cookie: string, body: unknown) =>
    api.request(`/api/v1/admin/apps/${appId}`, {
      method: "PATCH",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  const ownerOf = async () =>
    (await db.application.findUniqueOrThrow({ where: { id: appId } })).ownerId;

  await db.application.create({
    data: {
      id: appId,
      slug: `${prefix}-notes`,
      name: `${prefix}-notes`,
      category: "工具",
      type: "BOOKMARK",
      url: "https://notes.example.org/",
      enabled: true,
      ownerId: owner.id,
      roles: { create: { role: { connect: { key: "member" } } } },
      directoryRoles: { create: { role: { connect: { key: "member" } } } },
    },
  });

  const person_ = (id: string) => ({ personId: id });
  // Someone who does not manage the app cannot take it.
  assert.equal((await patch(next.cookie, { owner: person_(next.id) })).status, 404);
  let response = await patch(owner.cookie, { owner: null });
  assert.equal(response.status, 403);
  assert.equal((await patch(owner.cookie, { ownerId: next.id })).status, 403);
  assert.equal(
    (await patch(admin.cookie, { ownerId: null, owner: person_(owner.id) })).status,
    400,
  );
  response = await patch(owner.cookie, { owner: person_(outsider.id) });
  assert.equal(response.status, 400);
  assert.equal(await error(response), "owner_not_member");
  response = await patch(owner.cookie, { owner: person_(randomUUID()) });
  assert.equal(await error(response), "unknown_owner");
  assert.equal(await ownerOf(), owner.id);

  // The owner can find who to hand it to: active people who can use lab services, by name.
  const candidates = async (cookie: string, query: string) =>
    api.request(`/api/v1/admin/apps/${appId}/owner-candidates?query=${encodeURIComponent(query)}`, {
      headers: { cookie, origin: config.PUBLIC_ORIGIN, "x-requested-with": "XMLHttpRequest" },
    });
  assert.equal((await candidates(next.cookie, prefix)).status, 404);
  const found = (await (await candidates(owner.cookie, prefix)).json()) as {
    people: { id: string; username: string }[];
    roles: { id: string }[];
  };
  const ids = found.people.map((person) => person.id);
  assert.ok(ids.includes(next.id) && ids.includes(admin.id) && ids.includes(owner.id));
  assert.ok(!ids.includes(outsider.id), "non-member accounts cannot own apps");

  // The owner hands it to another member, who is told.
  response = await patch(owner.cookie, { owner: person_(next.id) });
  assert.equal(response.status, 200);
  assert.equal(await ownerOf(), next.id);
  const notice = await db.notification.findFirst({
    where: { recipientId: next.id, topic: "membership.app_owner_transferred" },
  });
  assert.ok(notice, "the new owner is notified");
  // The former owner no longer manages it.
  assert.equal((await patch(owner.cookie, { owner: person_(owner.id) })).status, 404);

  // An administrator may give it to anyone, or to the lab (the admin role, named 管理員).
  assert.equal((await patch(admin.cookie, { owner: person_(outsider.id) })).status, 200);
  const adminRole = await db.role.findUniqueOrThrow({ where: { key: "admin" } });
  response = await patch(admin.cookie, { owner: { roleId: adminRole.id } });
  assert.equal(response.status, 200);
  const labView = (await response.json()) as {
    owner: { kind: string; name: string };
    mine: boolean;
  };
  assert.deepEqual(
    [labView.owner.kind, labView.owner.name, labView.mine],
    ["role", "管理員", true],
  );
  assert.equal(await ownerOf(), null);

  // ── Team roles (系統設定 › 角色) and a role as 負責人 ──
  const call = (cookie: string, path: string, method = "GET", body?: unknown) =>
    api.request(`/api/v1${path}`, {
      method,
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  // Only administrators manage roles; system roles stay fixed.
  assert.equal((await call(owner.cookie, "/admin/roles")).status, 403);
  const created = await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 影像組` });
  assert.equal(created.status, 201);
  const team = (await created.json()) as { id: string; key: string; team: boolean };
  roles.push(team.id);
  assert.match(team.key, /^team:[0-9a-f]{8}$/);
  assert.equal(team.team, true);
  assert.equal(
    (await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 影像組` })).status,
    409,
    "names are unique",
  );
  const member = await db.role.findUniqueOrThrow({ where: { key: "member" } });
  assert.equal((await call(admin.cookie, `/admin/roles/${member.id}/delete`, "POST")).status, 409);
  const other = (await (
    await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 機器人組` })
  ).json()) as { id: string };
  roles.push(other.id);
  for (const who of [owner, next])
    assert.equal(
      (await call(admin.cookie, `/admin/roles/${team.id}/members`, "POST", { userId: who.id }))
        .status,
      200,
    );
  for (const account of [owner, next]) {
    assert.equal(
      (await candidates(account.cookie, "")).status,
      401,
      "membership changes revoke existing sessions",
    );
    account.cookie = await signIn(account.id);
  }
  // An administrator hands the app to the role: every holder is told and manages it.
  response = await patch(admin.cookie, { owner: { roleId: team.id } });
  assert.equal(response.status, 200);
  const view = (await response.json()) as { owner: unknown; section: string };
  assert.deepEqual(view.owner, {
    kind: "role",
    id: team.id,
    key: team.key,
    name: `${prefix} 影像組`,
  });
  assert.equal(view.section, "category", "a public category still comes first");
  const told = await db.notification.findMany({
    where: {
      topic: "membership.app_owner_transferred",
      recipientId: { in: [owner.id, next.id] },
    },
  });
  assert.ok(
    told.some((item) => item.recipientId === owner.id) &&
      told.some((item) => item.recipientId === next.id),
    "holders are notified",
  );
  const app = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([app.ownerId, app.ownerRoleId], [null, team.id]);
  const deletion = await call(admin.cookie, `/admin/roles/${team.id}/deletion`);
  assert.equal(deletion.status, 200);
  const impact = (await deletion.json()) as { ownedApps: { id: string; name: string }[] };
  assert.deepEqual(impact.ownedApps, [{ id: app.id, name: app.name }]);
  const blocked = await call(admin.cookie, `/admin/roles/${team.id}/delete`, "POST");
  assert.equal(blocked.status, 409);
  assert.equal(await error(blocked), "role_in_use");
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: app.id } })).ownerRoleId,
    team.id,
  );
  // A holder manages it (and finds it in 我的應用); a non-holder gets 404.
  assert.equal((await patch(owner.cookie, { name: `${prefix}-notes-2` })).status, 200);
  const mine = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
  }[];
  assert.ok(mine.some((item) => item.id === appId));
  assert.equal((await patch(outsider.cookie, { name: "x" })).status, 403);
  const stranger = await person("stranger", ["member"]);
  assert.equal((await patch(stranger.cookie, { name: "x" })).status, 404);
  // A holder may offer only the roles they hold, and hand it only to those.
  const offered = (await (await candidates(owner.cookie, "")).json()) as {
    roles: { id: string }[];
  };
  assert.deepEqual(
    offered.roles.map((item) => item.id),
    [team.id],
  );
  response = await patch(owner.cookie, { owner: { roleId: other.id } });
  assert.equal(await error(response), "role_not_held");
  // A system role other than the admin role is no owner; members cannot pick the admin role.
  response = await patch(admin.cookie, { owner: { roleId: member.id } });
  assert.equal(await error(response), "unknown_owner");
  response = await patch(owner.cookie, { owner: { roleId: adminRole.id } });
  assert.equal(await error(response), "role_not_held");
  // Administrators are offered the admin role first, by its readable name.
  const adminOffer = (await (await candidates(admin.cookie, "")).json()) as {
    roles: { id: string; name: string }[];
  };
  assert.deepEqual(adminOffer.roles[0], {
    ...adminOffer.roles[0],
    id: adminRole.id,
    name: "管理員",
  });
  assert.ok(adminOffer.roles.some((item) => item.id === team.id));
  // Leaving the role ends managing the app at once.
  assert.equal(
    (await call(admin.cookie, `/admin/roles/${team.id}/members/${owner.id}`, "DELETE")).status,
    200,
  );
  assert.equal((await patch(owner.cookie, { name: "x" })).status, 401);
  owner.cookie = await signIn(owner.id);
  assert.equal((await patch(owner.cookie, { name: "x" })).status, 404);

  assert.equal((await patch(admin.cookie, { owner: null })).status, 200);
  assert.equal((await patch(next.cookie, { name: "x" })).status, 404);
  const unassigned = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([unassigned.ownerId, unassigned.ownerRoleId], [null, null]);
  assert.equal((await patch(admin.cookie, { ownerId: owner.id })).status, 200);
  assert.equal(await ownerOf(), owner.id);
  // One owner at a time, enforced by the database too.
  await assert.rejects(
    db.application.update({
      where: { id: appId },
      data: { ownerId: admin.id, ownerRoleId: other.id },
    }),
  );
  // A deleted owner leaves an administrator-only application.
  const leaving = await person("leaving", ["member"]);
  await db.application.update({
    where: { id: appId },
    data: { ownerId: leaving.id, ownerRoleId: null },
  });
  await db.user.delete({ where: { id: leaving.id } });
  const orphan = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([orphan.ownerId, orphan.ownerRoleId], [null, null]);

  // ── A route and its sign-in app are one entry with one owner ──
  const routeApp = await db.application.create({
    data: {
      id: routeAppId,
      slug: `${prefix}-route`,
      name: `${prefix} Notes`,
      category: "基礎建設",
      type: "FORWARD_AUTH",
      url: "https://signin.example.test/",
      ownerRole: { connect: { key: "admin" } },
    },
  });
  await db.application.create({
    data: {
      id: ssoAppId,
      slug: `${prefix}-sso`,
      name: `${prefix} Notes 登入`,
      category: "基礎建設",
      type: "OIDC",
      url: "https://signin.example.test/",
      oidcClientId: `${prefix}-sso-client`,
      ownerId: owner.id,
    },
  });
  await db.appRoute.create({
    data: {
      id: routeId,
      applicationId: routeApp.id,
      hostnameLabel: `${prefix}-notes`,
      upstreamScheme: "https",
      upstreamHost: "10.20.0.46",
      upstreamPort: 8006,
    },
  });
  const pair = async () =>
    (
      await db.application.findMany({
        where: { id: { in: [routeAppId, ssoAppId] } },
        select: { ownerId: true, ownerRoleId: true },
      })
    ).map((row) => [row.ownerId, row.ownerRoleId]);
  const link = () =>
    call(admin.cookie, `/admin/app-routes/${routeId}/sso`, "POST", { applicationId: ssoAppId });
  const handOff = (id: string, next: unknown) =>
    call(admin.cookie, `/admin/apps/${id}`, "PATCH", { owner: next });
  // Linking never moves ownership: the two owners must already agree, else it is refused.
  const refused = await link();
  assert.equal(refused.status, 409);
  assert.equal(await error(refused), "sso_owner_mismatch");
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: ssoAppId } })).ownerId,
    owner.id,
    "a refused link changes no owner",
  );
  // Aligning the sign-in app with its route first (an administrator hands it to the admin role).
  assert.equal((await handOff(ssoAppId, { roleId: adminRole.id })).status, 200);
  assert.equal((await link()).status, 200);
  assert.deepEqual(await pair(), [
    [null, adminRole.id],
    [null, adminRole.id],
  ]);
  // The database refuses a mismatched pair even when the app layer is bypassed.
  const strayRoute = await db.application.create({
    data: {
      slug: `${prefix}-stray-route`,
      name: `${prefix} stray route`,
      category: "工具",
      type: "FORWARD_AUTH",
      url: "https://stray.example.org/",
      ownerRole: { connect: { key: "admin" } },
    },
  });
  const strayApp = await db.application.create({
    data: {
      slug: `${prefix}-stray-sso`,
      name: `${prefix} stray sso`,
      category: "工具",
      type: "OIDC",
      url: "https://stray.example.org/",
      oidcClientId: `${prefix}-stray-client`,
      ownerId: owner.id,
    },
  });
  await assert.rejects(
    db.appRoute.create({
      data: {
        hostnameLabel: `${prefix}-stray`,
        applicationId: strayRoute.id,
        ssoApplicationId: strayApp.id,
        upstreamScheme: "https",
        upstreamHost: "10.20.0.46",
        upstreamPort: 8006,
      },
    }),
    /sso_owner_mismatch/,
  );
  await db.application.deleteMany({ where: { id: { in: [strayRoute.id, strayApp.id] } } });
  // Its former owner no longer has it in 我的應用 (nor can manage it).
  const ownerMine = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
  }[];
  assert.ok(!ownerMine.some((item) => item.id === ssoAppId));
  // Handing either half on hands both, with one notice about the route.
  const routePatch = (body: unknown, id: string) =>
    call(admin.cookie, `/admin/apps/${id}`, "PATCH", body);
  assert.equal((await routePatch({ owner: person_(owner.id) }, ssoAppId)).status, 200);
  assert.deepEqual(await pair(), [
    [owner.id, null],
    [owner.id, null],
  ]);
  const notices = await db.notification.findMany({
    where: {
      recipientId: owner.id,
      topic: "membership.app_owner_transferred",
      subjectId: { in: [routeAppId, ssoAppId] },
    },
  });
  assert.deepEqual(
    notices.map((item) => item.subjectId),
    [routeAppId],
    "one notice, about the route",
  );
  // 我的應用 lists the entry once: the route, not its sign-in app.
  const listed = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
    mine: boolean;
  }[];
  assert.ok(listed.some((item) => item.id === routeAppId && item.mine));
  assert.ok(!listed.some((item) => item.id === ssoAppId));
  // Both halves stay manageable by the owner (the full list still has the sign-in app's record).
  const manageable = (await (await call(owner.cookie, "/admin/apps")).json()) as { id: string }[];
  assert.ok([routeAppId, ssoAppId].every((id) => manageable.some((item) => item.id === id)));
  assert.equal((await routePatch({ owner: { roleId: adminRole.id } }, routeAppId)).status, 200);
  assert.deepEqual(await pair(), [
    [null, adminRole.id],
    [null, adminRole.id],
  ]);
  // INFRA covers both management records, including transfers through the linked SSO app.
  await db.appRoute.update({ where: { id: routeId }, data: { zone: "INFRA" } });
  const infra = await person("infra", ["member", "admin"]);
  const disabled = await person("disabled", ["admin"]);
  await db.user.update({ where: { id: disabled.id }, data: { status: "DISABLED" } });
  for (const id of [routeAppId, ssoAppId]) {
    const choices = await call(admin.cookie, `/admin/apps/${id}/owner-candidates?query=${prefix}`);
    assert.equal(choices.status, 200);
    const result = (await choices.json()) as { people: { id: string }[]; roles: { key: string }[] };
    assert.deepEqual(result.people.map(({ id }) => id).sort(), [admin.id, infra.id].sort());
    assert.deepEqual(result.roles, []);
    const unfiltered = await call(admin.cookie, `/admin/apps/${id}/owner-candidates`);
    assert.deepEqual(
      ((await unfiltered.json()) as typeof result).roles.map(({ key }) => key),
      ["admin"],
    );
    for (const body of [
      { owner: person_(owner.id) },
      { owner: person_(disabled.id) },
      { owner: { roleId: team.id } },
      { owner: { roleId: member.id } },
      { ownerId: next.id },
    ]) {
      const denial = await routePatch(body, id);
      assert.equal(denial.status, 409);
      assert.equal(await error(denial), "infra_owner_admin_only");
    }
  }
  assert.deepEqual(await pair(), [
    [null, adminRole.id],
    [null, adminRole.id],
  ]);
  assert.equal((await handOff(ssoAppId, null)).status, 200);
  assert.deepEqual(await pair(), [
    [null, null],
    [null, null],
  ]);
  assert.equal((await handOff(routeAppId, { roleId: adminRole.id })).status, 200);
  assert.equal((await handOff(ssoAppId, person_(infra.id))).status, 200);
  assert.deepEqual(await pair(), [
    [infra.id, null],
    [infra.id, null],
  ]);
  await db.userRole.deleteMany({ where: { userId: infra.id, roleId: adminRole.id } });
  const demoted = await signIn(infra.id);
  for (const path of ["/admin/apps", "/admin/apps?owner=me"]) {
    const list = await call(demoted, path);
    assert.equal(list.status, 200);
    assert.ok(
      !((await list.json()) as { id: string }[]).some(
        ({ id }) => id === routeAppId || id === ssoAppId,
      ),
    );
  }
  for (const id of [routeAppId, ssoAppId]) {
    assert.equal((await call(demoted, `/admin/apps/${id}/owner-candidates`)).status, 404);
    assert.equal(
      (await call(demoted, `/admin/apps/${id}`, "PATCH", { name: "Denied" })).status,
      404,
    );
  }
  assert.equal((await call(demoted, `/admin/apps/${ssoAppId}/sso`)).status, 404);
  assert.equal((await handOff(routeAppId, { roleId: adminRole.id })).status, 200);
  // ── Two hand-offs of one pair at once: both succeed, and the pair ends with one owner ──
  for (let round = 0; round < 5; round++) {
    const race = await db.application.create({
      data: {
        slug: `${prefix}-race-${round}-route`,
        name: `${prefix} race route ${round}`,
        category: "工具",
        type: "FORWARD_AUTH",
        url: "https://race.example.org/",
        ownerRole: { connect: { key: "admin" } },
      },
    });
    const raceSso = await db.application.create({
      data: {
        slug: `${prefix}-race-${round}-sso`,
        name: `${prefix} race sso ${round}`,
        category: "工具",
        type: "OIDC",
        url: "https://race.example.org/",
        oidcClientId: `${prefix}-race-${round}-client`,
        ownerRole: { connect: { key: "admin" } },
      },
    });
    await db.appRoute.create({
      data: {
        hostnameLabel: `${prefix}-race-${round}`,
        applicationId: race.id,
        ssoApplicationId: raceSso.id,
        upstreamScheme: "https",
        upstreamHost: "10.20.0.46",
        upstreamPort: 8006,
      },
    });
    const [first, second] = await Promise.all([
      handOff(race.id, person_(next.id)),
      handOff(raceSso.id, person_(owner.id)),
    ]);
    assert.deepEqual([first.status, second.status], [200, 200], "no deadlock, no refusal");
    const [a, b] = await db.application.findMany({
      where: { id: { in: [race.id, raceSso.id] } },
      select: { id: true, ownerId: true, ownerRoleId: true },
    });
    const ends = [a!, b!];
    assert.equal(ends[0]!.ownerId, ends[1]!.ownerId, "both halves end with the same owner");
    assert.ok([next.id, owner.id].includes(ends[0]!.ownerId!));
    assert.equal(ends[0]!.ownerRoleId, null);
    await db.appRoute.deleteMany({ where: { hostnameLabel: `${prefix}-race-${round}` } });
    await db.application.deleteMany({ where: { id: { in: [race.id, raceSso.id] } } });
  }
} finally {
  await db.appRoute.deleteMany({ where: { hostnameLabel: { startsWith: prefix } } });
  await db.application.deleteMany({ where: { slug: { startsWith: prefix } } });
  await db.notification.deleteMany({ where: { recipientId: { in: people } } });
  await db.appRoute.deleteMany({ where: { id: routeId } });
  await db.application.deleteMany({ where: { id: { in: [appId, routeAppId, ssoAppId] } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.notification.deleteMany({ where: { recipientId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.role.deleteMany({ where: { id: { in: roles } } });
  await db.$disconnect();
}
