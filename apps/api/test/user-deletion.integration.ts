import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionToken, sessionCookieName, sessionDigest } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";
const config = readConfig({
  DATABASE_URL: testDatabaseUrl().href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "test-only-".repeat(4),
});
const db = createDb(config.DATABASE_URL);
const api = createApp({ db, config });
const expiresAt = new Date(Date.now() + 600_000);
async function person(name: string, admin = false) {
  return db.user.create({
    data: {
      email: name + "@example.test",
      username: name,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { role: { connect: { key: admin ? "admin" : "member" } } } },
    },
  });
}
async function browser(userId: string, mode: "weak" | "stale" | "strong" = "strong") {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      expiresAt,
      tokenHash: sessionDigest(token),
      authMethod: mode === "weak" ? "EMAIL" : "PASSKEY",
      strongVerified: mode !== "weak",
      verifiedAt: mode === "stale" ? new Date(0) : new Date(),
    },
  });
  return (path: string, method = "GET") =>
    api.request("/api/v1/admin/" + path, {
      method,
      headers: {
        cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + token,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
      },
    });
}
async function error(response: Response, status: number, code: string) {
  assert.equal(response.status, status, await response.clone().text());
  assert.deepEqual(await response.json(), { error: code });
}
try {
  assert.equal(config.NAS_USER_DELETION, "notice");
  assert.equal(await db.user.count(), 0);
  for (const key of ["member", "admin"])
    await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
  const admin = await person("operator", true);
  const recovering = await person("recovery", true);
  await db.user.update({ where: { id: recovering.id }, data: { mfaRecoveryRequired: true } });
  const target = await person("departed");
  const id = target.id;
  const read = "users/" + id + "/deletion";
  const remove = "users/" + id + "/delete";
  const follow = "user-deletion-follow-ups";
  const resolve = follow + "/" + id + "/resolve";
  const strong = await browser(admin.id);
  const weak = await browser(admin.id, "weak");
  const stale = await browser(admin.id, "stale");
  const member = await browser(id);
  await error(await member(read), 403, "forbidden");
  await error(await member(remove, "POST"), 403, "forbidden");
  await error(await member(follow), 403, "forbidden");
  await error(await weak(remove, "POST"), 403, "strong_factor_required");
  await error(await stale(remove, "POST"), 403, "recent_login_required");
  await error(await strong("users/" + admin.id + "/delete", "POST"), 409, "cannot_delete_self");
  const self = (await (await strong("users/" + admin.id + "/deletion")).json()) as {
    self: boolean;
    lastAdmin: boolean;
  };
  assert.equal(self.self, true);
  assert.equal(self.lastAdmin, true, "administrators in recovery cannot serve as a backup");
  const robot = await db.user.create({
    data: {
      username: "robot",
      email: "robot@example.test",
      displayName: "Robot",
      kind: "AUTOMATION",
    },
  });
  await error(await strong("users/" + robot.id + "/delete", "POST"), 404, "not_found");
  const app = await db.application.create({
    data: {
      slug: "demo",
      ownerId: id,
      type: "BOOKMARK",
      name: "Demo",
      url: "https://demo.example.test/",
      category: "Apps",
    },
  });
  const cli = await db.session.create({
    data: {
      userId: id,
      authMethod: "PASSKEY",
      tokenHash: sessionDigest(sessionToken()),
      expiresAt,
    },
  });
  const grantId = randomUUID();
  await db.cliSession.create({
    data: { userId: id, sessionId: cli.id, grantId, deviceLabel: "test" },
  });
  await db.oidcArtifact.create({
    data: { kind: "RefreshToken", id: randomUUID(), grantId, ciphertext: new Uint8Array(32) },
  });
  await db.apiToken.create({
    data: {
      userId: id,
      expiresAt,
      name: "test",
      prefix: "kwp_test",
      tokenHash: sessionDigest(sessionToken()),
      scopes: ["PROFILE_READ"],
    },
  });
  await db.accessToken.create({
    data: {
      ownerId: id,
      name: "route",
      kind: "PERSONAL",
      prefix: "kwy_test",
      tokenHash: sessionDigest(sessionToken()),
    },
  });
  const identity = {
    provider: "GITHUB" as const,
    providerUserId: "12345",
    username: "example-user",
  };
  await db.externalIdentity.create({ data: { ...identity, userId: id } });
  await db.githubGrant.create({
    data: {
      providerUserId: identity.providerUserId,
      username: identity.username,
      organization: "example",
      scope: "",
      state: "owned",
    },
  });
  await db.personalPrefix.create({ data: { prefix: "reserved-test", userId: id } });
  await db.nasAccount.create({
    data: { userId: id, username: "managed-test", nasUid: 1234, status: "ACTIVE" },
  });
  const res = await strong(read);
  assert.equal(res.status, 200);
  const view = (await res.json()) as {
    apps: { id: string }[];
    sessions: number;
    cliSessions: number;
    apiTokens: number;
    accessTokens: number;
    signInLinks: string[];
    nas: { action: string };
  };
  assert.deepEqual(
    view.apps.map((row) => row.id),
    [app.id],
  );
  assert.deepEqual(
    [view.sessions, view.cliSessions, view.apiTokens, view.accessTokens],
    [1, 1, 1, 1],
  );
  assert.deepEqual(view.signInLinks, ["GITHUB"]);
  assert.equal(view.nas.action, "notice");
  await error(await strong(remove, "POST"), 409, "apps_owned");
  await db.application.update({ where: { id: app.id }, data: { ownerId: admin.id } });
  await db.nasAccount.update({
    where: { userId: id },
    data: { leaseUntil: expiresAt, leaseToken: randomUUID() },
  });
  await error(await strong(remove, "POST"), 409, "nas_sync_busy");
  await db.nasAccount.update({
    where: { userId: id },
    data: { leaseUntil: null, leaseToken: null },
  });
  config.NAS_USER_DELETION = "disable";
  await error(await strong(remove, "POST"), 409, "nas_disable_failed");
  await db.nasAccount.update({ where: { userId: id }, data: { nasUid: null } });
  await error(await strong(remove, "POST"), 409, "nas_identity_unverified");
  assert.equal(await db.user.count({ where: { id } }), 1);
  assert.equal(await db.userDeletionFollowUp.count(), 0);
  assert.equal(await db.auditEvent.count({ where: { action: "user.delete" } }), 0);
  await db.nasAccount.update({ where: { userId: id }, data: { nasUid: 1234 } });
  config.NAS_USER_DELETION = "notice";
  const result = await strong(remove, "POST");
  assert.equal(result.status, 200, await result.clone().text());
  assert.deepEqual(await result.json(), { ok: true, nasAction: "notice", followUp: true });
  await error(await strong(remove, "POST"), 404, "not_found");
  assert.equal(await db.user.count({ where: { id } }), 0);
  assert.equal(await db.cliSession.count({ where: { userId: id } }), 0);
  assert.equal(await db.session.count({ where: { userId: id } }), 0);
  assert.equal(await db.apiToken.count({ where: { userId: id } }), 0);
  assert.equal(await db.accessToken.count({ where: { ownerId: id } }), 0);
  assert.equal(await db.oidcArtifact.count({ where: { grantId } }), 0);
  assert.equal(
    (await db.personalPrefix.findUniqueOrThrow({ where: { prefix: "reserved-test" } })).userId,
    null,
  );
  assert.equal((await db.githubGrant.findFirstOrThrow()).state, "review");
  const items = (await (await strong(follow)).json()) as {
    items: { userId: string; nas: unknown; identities: unknown[] }[];
  };
  assert.equal(items.items.length, 1);
  assert.equal(items.items[0]?.userId, id);
  assert.deepEqual(items.items[0]?.nas, { username: "managed-test", uid: 1234, action: "notice" });
  assert.deepEqual(items.items[0]?.identities, [identity]);
  await error(await weak(resolve, "POST"), 403, "strong_factor_required");
  await error(await stale(resolve, "POST"), 403, "recent_login_required");
  assert.deepEqual(await (await strong(resolve, "POST")).json(), { ok: true });
  await error(await strong(resolve, "POST"), 404, "not_found");
  assert.deepEqual(await (await strong(follow)).json(), { items: [] });
  assert.equal(
    (await db.userDeletionFollowUp.findUniqueOrThrow({ where: { userId: id } })).reviewedById,
    admin.id,
  );
  assert.equal((await db.githubGrant.findFirstOrThrow()).state, "review");
  const clean = await person("clean");
  const path = "users/" + clean.id + "/delete";
  const results = await Promise.all([strong(path, "POST"), strong(path, "POST")]);
  assert.equal(results.filter((row) => row.status === 200).length, 1);
  assert.ok(results.every((row) => [200, 404, 409].includes(row.status)));
  assert.equal(
    await db.auditEvent.count({ where: { targetId: clean.id, action: "user.delete" } }),
    1,
  );
} finally {
  await db.$disconnect();
}
