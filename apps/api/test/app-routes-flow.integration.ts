import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { acceptConfig } from "../src/features/app-routes/agent-config.ts";
import { bumpAfterRestore } from "../src/features/gateway/restore.ts";
import { accessDigest } from "../src/features/app-routes/gateway-access.ts";
import {
  createAccessStreams,
  currentGeneration,
  pruneExpiredGatewaySessions,
} from "../src/features/gateway/access-state.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run: scripts/test-integration.sh app-routes-flow
const databaseUrl = testDatabaseUrl();
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const agentToken = "agent-".padEnd(40, "x");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.example.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
  GATEWAY_BLOCKED_CIDRS: "10.20.50.1/32",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "App route checks need an empty isolated user database");
assert.equal(await db.appRoute.count(), 0);
const app = createApp({ db, config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);

const role = async (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
await role("website:member");
const lab = await role(`lab-${suffix}`);
const person = (name: string, roleKeys: string[]) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@example.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const adminUser = await person("route-admin", ["admin"]);
const memberUser = await person("route-member", ["member"]);
const websiteUser = await person("route-website", ["website:member"]);
const created: string[] = [];

async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

try {
  const adminCookie = await signIn(adminUser.id);
  const memberCookie = await signIn(memberUser.id);
  const websiteCookie = await signIn(websiteUser.id);
  const call = (path: string, body?: unknown, cookie = adminCookie, method?: string) =>
    app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;

  // Members and admins; network settings stay admin-only.
  assert.equal((await call("/admin/app-routes", undefined, websiteCookie)).status, 403);
  assert.equal((await call("/admin/app-routes", undefined, "")).status, 401);
  assert.equal((await call("/admin/app-routes", undefined, memberCookie)).status, 200);
  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "x" }, memberCookie))
      .status,
    403,
  );

  // Public/private networks: canonical, unique, with hard-denied host ranges rejected.
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "127.0.0.0/8", label: "x" })),
    "network_blocked",
  );
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "fd20:ce::254/128", label: "x" })),
    "network_blocked",
  );
  for (const cidr of ["140.116.0.0/16", "2001:4860::/32"]) {
    const response = await call("/admin/app-routes/networks", { cidr, label: "Public approval" });
    assert.equal(response.status, 200);
    const registered = (await response.json()) as { id: string };
    assert.equal(
      (await call(`/admin/app-routes/networks/${registered.id}/delete`, {})).status,
      200,
    );
  }
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "10.20.1.0/16", label: "x" })),
    "invalid_cidr",
  );
  const network = (await (
    await call("/admin/app-routes/networks", { cidr: "10.20.0.0/16", label: "office" })
  ).json()) as { id: string; cidr: string };
  assert.equal(network.cidr, "10.20.0.0/16");
  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.20.0.0/16", label: "again" })).status,
    409,
  );

  const base = {
    name: "Jupyter",
    hostnameLabel: `nb-${suffix}`,
    upstream: { scheme: "http", host: "10.20.50.20", port: 8888, insecure: false },
    enabled: true,
    accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: true } },
    accessRoles: [lab.key],
    sourceAllowlist: ["140.116.0.0/16", "203.0.113.7"],
    listed: true,
    directoryRoles: [lab.key],
  };
  for (const [patch, expected] of [
    [{ upstream: { ...base.upstream, host: "8.8.8.8" } }, "network_not_approved"],
    [{ upstream: { ...base.upstream, host: "10.20.50.1" } }, "blocked_target"],
    [{ upstream: { ...base.upstream, host: "169.254.169.254" } }, "blocked_target"],
    [{ upstream: { ...base.upstream, host: "nas.lab" } }, "not_ip"],
    [{ hostnameLabel: "login" }, "reserved_hostname"],
    [{ hostnameLabel: "a.b" }, "invalid_hostname"],
    [{ sourceAllowlist: ["not-a-network"] }, "invalid_source_allowlist"],
    [{ accessRoles: [] }, "roles_required"],
    [{ accessRoles: ["no-such-role"] }, "unknown_role"],
    [
      { accessPolicy: { mode: "SIGN_IN", members: { enabled: false, rolesOnly: false } } },
      "audience_required",
    ],
  ] as const)
    assert.equal(
      await error(await call("/admin/app-routes", { ...base, ...patch })),
      expected,
      JSON.stringify(patch),
    );

  const createdRoute = await call("/admin/app-routes", base);
  assert.equal(createdRoute.status, 200);
  const route = (await createdRoute.json()) as {
    id: string;
    revision: number;
    applicationId: string;
    ingress: "INTERNAL" | "WAN";
    hostname: string;
    sourceAllowlist: string[];
  };
  created.push(route.id);
  assert.equal(route.ingress, "WAN", "new routes default to the public entrance");
  assert.equal((await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).ingress, "WAN");
  // The database refuses it too, whatever writes the row.
  await assert.rejects(
    db.appRoute.update({ where: { id: route.id }, data: { membersEnabled: false } }),
    /AppRoute_sign_in_audience/,
  );
  assert.equal(route.hostname, `nb-${suffix}.apps.example.test`);
  assert.deepEqual(route.sourceAllowlist, ["140.116.0.0/16", "203.0.113.7/32"]);
  const application = await db.application.findUniqueOrThrow({
    where: { id: route.applicationId },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(application.type, "FORWARD_AUTH");
  assert.equal(application.url, `https://nb-${suffix}.apps.example.test/`);
  assert.deepEqual(
    application.roles.map((row) => row.role.key),
    [lab.key],
  );
  assert.equal((await call("/admin/app-routes", base)).status, 409, "hostname is unique");

  // New routes are listed under 未分類 unless another category is chosen; editing follows.
  assert.equal(application.category, "未分類");
  const recategorized = await call(
    `/admin/app-routes/${route.id}`,
    { expectedRevision: route.revision, category: "研究工具" },
    adminCookie,
    "PATCH",
  );
  assert.equal(recategorized.status, 200);
  const recategorizedRoute = (await recategorized.json()) as { revision: number; category: string };
  assert.equal(recategorizedRoute.category, "研究工具");
  route.revision = recategorizedRoute.revision;
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: route.applicationId } })).category,
    "研究工具",
  );
  assert.equal(
    (
      await call(
        `/admin/app-routes/${route.id}`,
        { expectedRevision: route.revision, category: " " },
        adminCookie,
        "PATCH",
      )
    ).status,
    400,
  );
  // Routes pick from the same shared category list as every other entry.
  const overviewCategories = (
    (await (await call("/admin/app-categories")).json()) as { categories: string[] }
  ).categories;
  assert.ok(
    overviewCategories.includes("未分類") && overviewCategories.includes("研究工具"),
    JSON.stringify(overviewCategories),
  );

  // The generic app editor cannot take over a route's address, access or switch.
  assert.equal(
    await error(
      await call(
        `/admin/apps/${route.applicationId}`,
        { url: "https://elsewhere.example/" },
        adminCookie,
        "PATCH",
      ),
    ),
    "managed_by_app_route",
  );
  assert.equal(
    await error(await call(`/admin/apps/${route.applicationId}/disable`, {})),
    "managed_by_app_route",
  );

  // Removing a network a route uses is never refused; first the preview lists what it changes.
  // A member cannot read it.
  assert.equal(
    (await call(`/admin/app-routes/networks/${network.id}/deletion`, undefined, memberCookie))
      .status,
    403,
  );
  const networkPreview = (await (
    await call(`/admin/app-routes/networks/${network.id}/deletion`)
  ).json()) as { network: { cidr: string; routes: number }; unserved: { id: string }[] };
  assert.equal(networkPreview.network.cidr, "10.20.0.0/16");
  assert.deepEqual(
    networkPreview.unserved.map((item) => item.id),
    [route.id],
  );

  // Every change applies at once: the version is signed in the change's own transaction.
  type Changed = { revision: number; receipt: { revision: number; configVersion: number } };
  type Streamed = { config?: { version: number; body: string; signature: string } };
  const agentGet = (token: string, query = "") =>
    app.request(`/api/v1/gateway-agent/stream${query}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  const created1 = await db.gatewayConfigVersion.findFirstOrThrow({ orderBy: { version: "desc" } });
  const toggled = await call(
    `/admin/app-routes/${route.id}`,
    {
      expectedRevision: route.revision,
      accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
    },
    adminCookie,
    "PATCH",
  );
  assert.equal(toggled.status, 200);
  const afterToggle = (await toggled.json()) as Changed;
  assert.equal(afterToggle.receipt.revision, afterToggle.revision);
  assert.equal(
    afterToggle.receipt.configVersion,
    created1.version,
    "SSO vs SSO_ROLES is access state, not configuration: no new version",
  );
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: route.applicationId } })).anyAccount,
    true,
  );
  // A stale editor turning it off merges (nobody changed `enabled`)…
  const merged = await call(
    `/admin/app-routes/${route.id}`,
    { expectedRevision: route.revision, enabled: false },
    adminCookie,
    "PATCH",
  );
  assert.equal(merged.status, 200);
  const afterMerge = (await merged.json()) as Changed & {
    accessPolicy: unknown;
    enabled: boolean;
  };
  assert.deepEqual(
    afterMerge.accessPolicy,
    {
      mode: "SIGN_IN",
      members: { enabled: true, rolesOnly: false },
      externals: { enabled: false },
    },
    "the other change stays",
  );
  assert.equal(afterMerge.enabled, false);
  assert.ok(afterMerge.receipt.configVersion > created1.version, "enabled is served: new version");
  // …but changing a field someone else changed since is a conflict that names them.
  const conflict = await call(
    `/admin/app-routes/${route.id}`,
    {
      expectedRevision: route.revision,
      accessPolicy: { mode: "PUBLIC", members: { enabled: true, rolesOnly: false } },
    },
    adminCookie,
    "PATCH",
  );
  assert.equal(conflict.status, 409);
  assert.deepEqual((await conflict.json()) as unknown, {
    error: "route_revision_conflict",
    conflictingFields: ["access"],
    by: { name: "route-admin" },
    at: (
      await db.appRouteRevision.findUniqueOrThrow({
        where: { routeId_revision: { routeId: route.id, revision: afterToggle.revision } },
      })
    ).createdAt.toISOString(),
  });
  route.revision = afterMerge.revision;
  // 復原: back to before the switch, as a new revision.
  const undone = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: route.revision - 1,
    expectedRevision: route.revision,
  });
  assert.equal(undone.status, 200);
  const afterUndo = (await undone.json()) as Changed & { enabled: boolean; accessPolicy: unknown };
  assert.equal(afterUndo.enabled, true);
  assert.deepEqual(afterUndo.accessPolicy, {
    mode: "SIGN_IN",
    externals: { enabled: false },
    members: { enabled: true, rolesOnly: false },
  });
  route.revision = afterUndo.revision;
  assert.equal(
    (
      await call(`/admin/app-routes/${route.id}/revert`, {
        toRevision: 1,
        expectedRevision: route.revision - 1,
      })
    ).status,
    409,
    "someone (here: the undo) changed it since",
  );
  const history = (await (await call(`/admin/app-routes/${route.id}/history`)).json()) as {
    revisions: { revision: number; source: string; changed: string[] }[];
  };
  assert.deepEqual(
    history.revisions.map((item) => [item.revision, item.source, item.changed]),
    [
      [route.revision, "REVERT", ["enabled"]],
      [route.revision - 1, "WEB", ["enabled"]],
      [route.revision - 2, "WEB", ["access"]],
      [route.revision - 3, "WEB", ["category"]],
      [1, "WEB", []],
    ],
  );

  const version = (await db.gatewayConfigVersion.findFirstOrThrow({ orderBy: { version: "desc" } }))
    .version;
  assert.equal((await agentGet("wrong-token-".padEnd(40, "y"))).status, 401);
  const fresh = (await (await agentGet(agentToken)).json()) as Streamed;
  assert.ok(fresh.config, "an agent with no applied version gets the signed config");
  const signed = fresh.config;
  assert.equal(signed.version, version);
  // Without `access` the access state always comes back, so the reply never waits here.
  const conditional = async (applied: number) =>
    ((await (await agentGet(agentToken, `?config=${applied}`)).json()) as Streamed).config;
  assert.equal(await conditional(version), undefined, "the applied version is not resent");
  assert.equal(
    (await conditional(version + 1))?.version,
    version,
    "an agent ahead of Keyway gets the latest copy and refuses it as a rollback",
  );
  const decision = acceptConfig(signed, null, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in decision && decision.config.routes[0]?.access.mode === "SIGN_IN");
  assert.equal(decision.config.routes[0]?.ingress, "WAN");
  assert.deepEqual(decision.quarantined, [{ routeId: route.id, code: "wan_disabled" }]);
  // Admin-managed routes stay out of a member's view.
  assert.deepEqual(
    ((await (await call("/admin/app-routes", undefined, memberCookie)).json()) as { routes: [] })
      .routes,
    [],
  );

  // Agent report: bearer only, no origin needed; visible to admins.
  const report = await app.request("/api/v1/gateway-agent/report", {
    method: "POST",
    headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      agentId: "gw-test",
      appliedVersion: version,
      error: null,
      certificateNotAfter: null,
      routeErrors: [{ routeId: route.id, code: "wan_disabled" }],
    }),
  });
  assert.equal(report.status, 200);
  type Overview = {
    routes: { id: string; revision: number }[];
    gateways: { agentId: string; appliedVersion: number; online: boolean }[];
    sync: {
      configVersion: number;
      agents: { agentId: string; routeErrors: { routeId: string; code: string }[] }[];
    };
  };
  const overview = (await (await call("/admin/app-routes")).json()) as Overview;
  assert.deepEqual(
    overview.gateways.map((gw) => [gw.agentId, gw.appliedVersion, gw.online]),
    [["gw-test", version, true]],
  );
  assert.equal(overview.sync.configVersion, version);
  assert.deepEqual(overview.sync.agents[0]!.routeErrors, [
    { routeId: route.id, code: "wan_disabled" },
  ]);
  // The member sees the agent but not the admin's route errors.
  const memberSync = (await (
    await call("/admin/app-routes/sync", undefined, memberCookie)
  ).json()) as Overview["sync"];
  assert.deepEqual(memberSync.agents[0]!.routeErrors, []);
  // The long poll answers at once with a changed cursor, and 204 when nothing changes.
  const { cursor } = (await (await call("/admin/app-routes/sync")).json()) as { cursor: string };
  const started = Date.now();
  const waited = await call(`/admin/app-routes/sync?since=${cursor}`);
  assert.equal(waited.status, 204);
  assert.ok(Date.now() - started >= 19_000, "it waited");

  // Two replicas build the same signed content for a generation, in one REPEATABLE READ read.
  const replicas = [1, 2].map(
    () => createAccessStreams(db, config.GATEWAY_CONFIG_SIGNING_KEY!, agentToken).identity,
  );
  const generationNow = await currentGeneration(db);
  const [first, second] = [await replicas[0]!.signed(generationNow), await replicas[1]!.signed(0)];
  assert.equal(first.generation, second.generation);
  assert.equal(first.digest, second.digest, "deterministic across replicas");
  assert.equal(accessDigest(JSON.parse(second.body)), first.digest);
  // An expired gateway session stays in the content (the agent checks expiry) until
  // housekeeping deletes it, which bumps the generation.
  const expiredSession = await db.session.findFirstOrThrow({ where: { userId: adminUser.id } });
  const anyRoute = await db.appRoute.findFirstOrThrow();
  await db.gatewaySession.create({
    data: {
      tokenHash: "e".repeat(64),
      userId: adminUser.id,
      routeId: anyRoute.id,
      sessionId: expiredSession.id,
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  const withExpired = await replicas[0]!.snapshot(await currentGeneration(db));
  assert.ok(withExpired.content.sessions.some((row) => row.hash === "e".repeat(64)));
  assert.ok((await pruneExpiredGatewaySessions(db)) >= 1);
  const pruned = await replicas[1]!.snapshot(await currentGeneration(db));
  assert.ok(pruned.generation > withExpired.generation, "housekeeping bumps the generation");
  assert.ok(!pruned.content.sessions.some((row) => row.hash === "e".repeat(64)));
  const idle = await currentGeneration(db);
  assert.equal(await pruneExpiredGatewaySessions(db), 0);
  assert.equal(await currentGeneration(db), idle, "nothing expired: no bump");

  // The state stream: config and access in one reply (acks are covered by the e2e check).
  const streamed = await app.request("/api/v1/gateway-agent/stream", {
    headers: { authorization: `Bearer ${agentToken}` },
  });
  assert.equal(streamed.status, 200);
  const both = (await streamed.json()) as {
    config: { version: number; body: string };
    access: { generation: number; digest: string };
  };
  assert.equal(both.config.version, version);
  // At least `idle`: the first stream request creates the identity key (a bump of its own).
  assert.ok(both.access.generation >= idle);
  const streamedBody = JSON.parse(both.config.body) as {
    format: number;
  };
  assert.equal(streamedBody.format, 2);

  // A member's own route: owned, invisible to others, applied without anyone publishing.
  const view = async (cookie: string) =>
    (await (await call("/admin/app-routes", undefined, cookie)).json()) as Overview;
  const ownCreated = await call(
    "/admin/app-routes",
    {
      ...base,
      name: "Member notebook",
      hostnameLabel: `mb-${suffix}`,
      ingress: "INTERNAL",
      upstream: { ...base.upstream, host: "10.20.50.21" },
    },
    memberCookie,
  );
  const own = (await ownCreated.json()) as Changed & { id: string; applicationId: string };
  created.push(own.id);
  assert.ok(own.receipt.configVersion > version, "the member's route is served at once");
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: own.applicationId } })).ownerId,
    memberUser.id,
  );
  assert.deepEqual(
    (await view(memberCookie)).routes.map((item) => item.id),
    [own.id],
  );
  for (const [path, body, method] of [
    [`/admin/app-routes/${route.id}`, { expectedRevision: 1, enabled: false }, "PATCH"],
    [`/admin/app-routes/${route.id}/delete`, {}, "POST"],
    [`/admin/app-routes/${route.id}/revert`, { toRevision: 1, expectedRevision: 1 }, "POST"],
    [`/admin/app-routes/${route.id}/history`, undefined, "GET"],
    [`/admin/apps/${route.applicationId}`, { name: "Taken" }, "PATCH"],
    [`/admin/apps/${route.applicationId}/disable`, {}, "POST"],
  ] as const)
    assert.equal((await call(path, body, memberCookie, method)).status, 404, path);

  // A change that would break the configuration is refused before anything is saved: an
  // operator block added after the route was saved leaves that route out of the configuration
  // (others still apply) and refuses changes to it with 422.
  const strict = createApp({
    db,
    config: { ...config, GATEWAY_BLOCKED_CIDRS: `${config.GATEWAY_BLOCKED_CIDRS},10.20.50.20/32` },
  });
  const strictCall = (path: string, body: unknown, cookie: string, method = "PATCH") =>
    strict.request(`/api/v1${path}`, {
      method,
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const ownRevision = (await view(memberCookie)).routes[0]!.revision;
  const ownSaved = await strictCall(
    `/admin/app-routes/${own.id}`,
    { expectedRevision: ownRevision, enabled: false },
    memberCookie,
  );
  assert.equal(ownSaved.status, 200, "someone else's blocked route does not freeze this change");
  const servedIds = async () =>
    (
      JSON.parse(
        (await db.gatewayConfigVersion.findFirstOrThrow({ orderBy: { version: "desc" } })).body,
      ) as { routes: { id: string }[] }
    ).routes.map((item) => item.id);
  assert.deepEqual(await servedIds(), [own.id], "the blocked route is left out");
  const leftOut = (await (
    await strict.request("/api/v1/admin/app-routes/sync", {
      headers: { cookie: adminCookie },
    })
  ).json()) as { notServed: { routeId: string; code: string }[] };
  assert.deepEqual(leftOut.notServed, [{ routeId: route.id, code: "invalid_config" }]);
  const blockedSave = await strictCall(
    `/admin/app-routes/${route.id}`,
    { expectedRevision: route.revision, name: "Renamed elsewhere" },
    adminCookie,
  );
  assert.equal(blockedSave.status, 400);
  assert.deepEqual(await blockedSave.json(), { error: "blocked_target" });

  // Deleting one's own route takes effect at once.
  const ownDeleted = (await (
    await call(`/admin/app-routes/${own.id}/delete`, {}, memberCookie)
  ).json()) as { ok: boolean; gatewayVersion: number; removalPending: boolean };
  assert.equal(ownDeleted.ok, true);
  assert.equal(ownDeleted.removalPending, false);
  assert.ok(ownDeleted.gatewayVersion > own.receipt.configVersion);
  created.splice(created.indexOf(own.id), 1);
  assert.deepEqual(await servedIds(), [route.id], "back once the block is gone");
  assert.equal(await db.appRouteRevision.count({ where: { routeId: own.id } }), 0, "cascade");

  // SSO mode lets any active account through forward-auth; SSO_ROLES needs the role.
  const host = `nb-${suffix}.apps.example.test`;
  const code = "c".repeat(43);
  const memberSession = await db.session.findFirstOrThrow({ where: { userId: memberUser.id } });
  const consent = async () => {
    await db.gatewayCode.deleteMany({ where: { appId: route.applicationId } });
    await db.gatewayCode.create({
      data: {
        codeHash: (await import("node:crypto")).createHash("sha256").update(code).digest("hex"),
        stateHash: (await import("node:crypto"))
          .createHash("sha256")
          .update("s".repeat(43))
          .digest("hex"),
        appId: route.applicationId,
        userId: memberUser.id,
        sessionId: memberSession.id,
        returnUrl: `https://${host}/lab`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    return app.request("/api/v1/gateway-agent/redeem", {
      method: "POST",
      headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
      body: JSON.stringify({ code, state: "s".repeat(43), routeId: route.id, host }),
    });
  };
  assert.equal((await consent()).status, 200, "SSO: any active account is admitted");
  const current = (await (await call("/admin/app-routes")).json()) as {
    routes: { id: string; revision: number }[];
  };
  const revision = current.routes.find((item) => item.id === route.id)!.revision;
  assert.equal(
    (
      await call(
        `/admin/app-routes/${route.id}`,
        {
          expectedRevision: revision,
          accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: true } },
        },
        adminCookie,
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal((await consent()).status, 400, "SSO_ROLES: a member without the role is refused");

  // Removing the network while the route uses it: the route stays saved, the gateway stops
  // serving it, and the sync status says its address is outside the approved networks.
  const networkRemoved = await call(`/admin/app-routes/networks/${network.id}/delete`, {});
  assert.equal(networkRemoved.status, 200);
  assert.deepEqual(
    ((await networkRemoved.json()) as { unserved: { id: string }[] }).unserved.map(
      (item) => item.id,
    ),
    [route.id],
  );
  assert.equal(await db.appRoute.count({ where: { id: route.id } }), 1, "the route is kept");
  assert.deepEqual(await servedIds(), [], "the route is left out of the configuration");
  const outside = (await (await call("/admin/app-routes/sync")).json()) as {
    notServed: { routeId: string; code: string }[];
  };
  assert.deepEqual(outside.notServed, [{ routeId: route.id, code: "network_not_approved" }]);
  assert.equal(
    (await call(`/admin/app-routes/networks/${network.id}/delete`, {})).status,
    404,
    "already removed",
  );

  // Delete removes the route and its application.
  assert.equal((await call(`/admin/app-routes/${route.id}/delete`, {})).status, 200);
  created.length = 0;
  assert.equal(await db.application.count({ where: { id: route.applicationId } }), 0);
  assert.ok(
    await db.auditEvent.count({ where: { actorId: adminUser.id, action: "app_route.revert" } }),
  );

  // After a restore the agents hold newer counters; the operator step moves both past them.
  const restoredLatest = await db.gatewayConfigVersion.findFirstOrThrow({
    orderBy: { version: "desc" },
  });
  const agentGeneration = (await currentGeneration(db)) + 50;
  const agentVersion = restoredLatest.version + 5;
  const bumped = await bumpAfterRestore(db, {
    accessAbove: agentGeneration,
    configAbove: agentVersion,
    signingKey: config.GATEWAY_CONFIG_SIGNING_KEY,
  });
  assert.equal(bumped.generation, agentGeneration + 1);
  assert.equal(bumped.configVersion, agentVersion + 1);
  const renumbered = await db.gatewayConfigVersion.findUniqueOrThrow({
    where: { version: agentVersion + 1 },
  });
  const accepted = acceptConfig(renumbered, agentVersion, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in accepted, "an agent holding the newer version accepts the renumbered copy");
  const original = acceptConfig(restoredLatest, null, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in original);
  assert.deepEqual(accepted.config.routes, original.config.routes, "same content");
  assert.equal(
    (await bumpAfterRestore(db, { accessAbove: 0, configAbove: 1, signingKey: "unused" }))
      .configVersion,
    agentVersion + 1,
    "never lowers either counter",
  );

  process.stdout.write(
    "App routes: member ownership, admin-only networks, public/private networks, blocked targets, unique hosts, guarded app editor, auto-apply with receipts, field merge and 409, revert and history, sync, agent token, SSO modes, delete.\n",
  );
} finally {
  for (const id of created) {
    const route = await db.appRoute.findUnique({ where: { id } });
    if (route) {
      await db.appRoute.delete({ where: { id } });
      await db.application.delete({ where: { id: route.applicationId } });
    }
  }
  await db.gatewayAgentReport.deleteMany({ where: { agentId: "gw-test" } });
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  const people = [adminUser.id, memberUser.id, websiteUser.id];
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.role.deleteMany({ where: { key: lab.key } });
  await db.$disconnect();
}
