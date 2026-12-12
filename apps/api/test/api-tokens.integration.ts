import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { noticeExpiringTokens } from "../src/features/access-tokens/expiry-notices.ts";
import { API_TOKENS_PER_USER } from "../src/features/api-tokens/tokens.ts";
import { pruneHistory } from "../src/features/retention/retention.ts";
import { LIMITS } from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Personal API tokens: scoped, never an administrator, never a recent identity check; created
// only after 確認是你本人, shown once, rotated with an overlap, revoked, expired, audited and
// announced before they end. Only sending operations are rate-limited by the guard.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("API tokens database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config, mailer: null });

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[], verifiedAgoMs = 0) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@keyway.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "PASSKEY",
          verifiedAt: new Date(Date.now() - verifiedAgoMs),
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

const browser = (cookie: string, method = "GET", body?: unknown) =>
  ({
    method,
    headers: { cookie, origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) satisfies RequestInit;
// A script: no Origin, no cookie.
const script = (token: string, method = "GET", body?: unknown) =>
  ({
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) satisfies RequestInit;
const errorOf = async (response: Response) =>
  ((await response.clone().json()) as { error: string }).error;

type Created = { token: string; item: { id: string; scopes: string[]; expiresAt: string } };
async function create(cookie: string, scopes: string[], name = "script", days = 30) {
  const response = await api.request(
    "/api/v1/me/api-tokens",
    browser(cookie, "POST", { name, scopes, expiresInDays: days }),
  );
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as Created;
}

try {
  await role("member");
  await role("admin");
  const member = await person("member", ["member"]);
  const stale = await person("stale", ["member"], 3_600_000);
  const admin = await person("admin", ["admin", "member"]);

  // Creating needs a recent identity check; at most a year.
  const refused = await api.request(
    "/api/v1/me/api-tokens",
    browser(stale.cookie, "POST", { name: "x", scopes: ["profile:read"], expiresInDays: 30 }),
  );
  assert.equal(refused.status, 403);
  assert.equal(await errorOf(refused), "recent_login_required");
  const tooLong = await api.request(
    "/api/v1/me/api-tokens",
    browser(member.cookie, "POST", { name: "x", scopes: ["profile:read"], expiresInDays: 366 }),
  );
  assert.equal(tooLong.status, 400, "at most a year");

  // The secret is shown once; only its hash is kept.
  const reader = await create(member.cookie, ["profile:read", "notifications:read"]);
  assert.match(reader.token, /^kwp_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(reader.item.scopes, ["notifications:read", "profile:read"]);
  const listed = (await (
    await api.request("/api/v1/me/api-tokens", browser(member.cookie))
  ).json()) as { items: { id: string; prefix: string }[] };
  assert.equal(listed.items.length, 1);
  assert.ok(!JSON.stringify(listed).includes(reader.token), "the secret is never listed");
  const stored = await db.apiToken.findUniqueOrThrow({ where: { id: reader.item.id } });
  assert.notEqual(stored.tokenHash, reader.token, "only a hash is kept");

  // Scope checks: allowed, missing scope, never for API tokens, invalid.
  const me = await api.request("/api/v1/me", script(reader.token));
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { id: string }).id, member.id);
  assert.equal((await api.request("/api/v1/notifications", script(reader.token))).status, 200);
  const missing = await api.request("/api/v1/apps", script(reader.token));
  assert.equal(missing.status, 403);
  assert.equal(await errorOf(missing), "insufficient_scope");
  assert.match(missing.headers.get("www-authenticate") ?? "", /scope="apps:read"/);
  for (const path of [
    "/api/v1/me/passkeys",
    "/api/v1/me/mfa",
    "/api/v1/me/reauth",
    "/api/v1/me/api-tokens",
    "/api/v1/me/access-tokens",
    "/api/v1/admin/users",
  ]) {
    const response = await api.request(path, script(reader.token));
    assert.equal(response.status, 403, path);
    assert.equal(await errorOf(response), "api_token_not_allowed", path);
  }
  const minted = await api.request(
    "/api/v1/me/api-tokens",
    script(reader.token, "POST", { name: "y", scopes: ["profile:read"], expiresInDays: 1 }),
  );
  assert.equal(minted.status, 403, "a token never mints another token");
  const signOut = await api.request("/api/v1/auth/logout", script(reader.token, "POST", {}));
  assert.equal(signOut.status, 403, "sign-in endpoints refuse tokens");
  const bogus = await api.request("/api/v1/me", script("kwp_not-a-real-token"));
  assert.equal(bogus.status, 401);
  assert.equal(await errorOf(bogus), "invalid_token");
  assert.ok((await db.apiToken.findUniqueOrThrow({ where: { id: reader.item.id } })).lastUsedAt);

  // An administrator's token acts without administrator rights.
  const otherApp = await db.application.create({
    data: {
      slug: "other",
      name: "Other",
      category: "工具",
      type: "BOOKMARK",
      url: "https://other.example.org/",
      enabled: true,
      ownerId: member.id,
    },
  });
  const asAdminCookie = await api.request(
    `/api/v1/admin/apps/${otherApp.id}`,
    browser(admin.cookie, "PATCH", { description: "by admin" }),
  );
  assert.equal(asAdminCookie.status, 200, "the administrator may in the browser");
  const adminToken = await create(admin.cookie, ["apps:write", "apps:read"]);
  const asAdminToken = await api.request(
    `/api/v1/admin/apps/${otherApp.id}`,
    script(adminToken.token, "PATCH", { description: "by script" }),
  );
  assert.ok([403, 404].includes(asAdminToken.status), `token got ${asAdminToken.status}`);
  const meAsAdmin = await api.request("/api/v1/me", script(adminToken.token));
  assert.equal(meAsAdmin.status, 403, "apps scopes do not read the profile");
  // The owner's token manages the owner's own app.
  const ownerToken = await create(member.cookie, ["apps:write"]);
  const asOwner = await api.request(
    `/api/v1/admin/apps/${otherApp.id}`,
    script(ownerToken.token, "PATCH", { description: "by the owner's script" }),
  );
  assert.equal(asOwner.status, 200, await asOwner.clone().text());

  // Writes by a token are audited.
  const writer = await create(member.cookie, ["notifications:write"]);
  const readAll = await api.request(
    "/api/v1/notifications/read-all",
    script(writer.token, "POST", {}),
  );
  assert.equal(readAll.status, 200, await readAll.clone().text());
  const trail = await db.auditEvent.findFirst({
    where: { action: "api_token.request", targetId: writer.item.id },
  });
  assert.equal(
    (trail?.detail as { operation?: string })?.operation,
    "POST /api/v1/notifications/read-all",
  );

  // Operations that send nothing are not rate-limited.
  for (let i = 0; i < 150; i++) {
    const response = await api.request(
      "/api/v1/notifications/read-all",
      script(writer.token, "POST", {}),
    );
    assert.equal(response.status, 200, `request ${i + 1} is not limited`);
  }

  // Invite links send mail: 20 an hour per person, then 429 with Retry-After. The guard counts
  // before the handler, so links for accounts that do not exist still count.
  const invite = () =>
    api.request(
      `/api/v1/admin/users/${randomUUID()}/invite-link`,
      browser(admin.cookie, "POST", {}),
    );
  for (let i = 0; i < LIMITS.memberInvite.limit; i++)
    assert.notEqual((await invite()).status, 429, `invite ${i + 1} is allowed`);
  const limited = await invite();
  assert.equal(limited.status, 429);
  const wait = Number(limited.headers.get("retry-after"));
  assert.ok(wait >= 1 && wait <= 3600, `Retry-After ${wait}`);
  assert.deepEqual(await limited.json(), { error: "rate_limited", retryAfter: wait });

  // Rotation keeps the old secret through the overlap; without one it ends at once.
  const rotated = await api.request(
    `/api/v1/me/api-tokens/${reader.item.id}/rotate`,
    browser(member.cookie, "POST", { overlapHours: 1 }),
  );
  assert.equal(rotated.status, 200);
  const next = ((await rotated.json()) as Created).token;
  assert.equal((await api.request("/api/v1/me", script(reader.token))).status, 200);
  assert.equal((await api.request("/api/v1/me", script(next))).status, 200);
  // Only the owner's browser can end the overlap. The new token retains exactly its scopes.
  const endOverlap = `/api/v1/me/api-tokens/${reader.item.id}/revoke-previous`;
  assert.equal((await api.request(endOverlap, browser("", "POST"))).status, 401);
  assert.equal((await api.request(endOverlap, browser(admin.cookie, "POST"))).status, 404);
  assert.equal((await api.request(endOverlap, script(next, "POST"))).status, 403);
  assert.equal((await api.request("/api/v1/me", script(reader.token))).status, 200);
  const ended = await api.request(endOverlap, browser(member.cookie, "POST"));
  assert.equal(ended.status, 200);
  assert.deepEqual(await ended.json(), { ok: true });
  const repeated = await api.request(endOverlap, browser(member.cookie, "POST"));
  assert.equal(repeated.status, 409);
  assert.equal(await errorOf(repeated), "no_previous");
  assert.equal((await api.request("/api/v1/me", script(reader.token))).status, 401);
  assert.equal((await api.request("/api/v1/me", script(next))).status, 200);
  assert.equal((await api.request("/api/v1/notifications", script(next))).status, 200);
  const stillMissing = await api.request("/api/v1/apps", script(next));
  assert.equal(stillMissing.status, 403);
  assert.equal(await errorOf(stillMissing), "insufficient_scope");

  const again = await api.request(
    `/api/v1/me/api-tokens/${reader.item.id}/rotate`,
    browser(member.cookie, "POST", { overlapHours: 0 }),
  );
  const latest = ((await again.json()) as Created).token;
  assert.equal((await api.request("/api/v1/me", script(next))).status, 401);
  assert.equal((await api.request("/api/v1/me", script(latest))).status, 200);

  // Someone else cannot revoke it; an administrator can; then it stops working.
  const notMine = await api.request(
    `/api/v1/me/api-tokens/${reader.item.id}/revoke`,
    browser(admin.cookie, "POST"),
  );
  assert.equal(notMine.status, 404);
  const adminList = (await (
    await api.request("/api/v1/admin/api-tokens", browser(admin.cookie))
  ).json()) as { items: { id: string }[] };
  assert.ok(adminList.items.some((item) => item.id === reader.item.id));
  const revoked = await api.request(
    `/api/v1/admin/api-tokens/${reader.item.id}/revoke`,
    browser(admin.cookie, "POST"),
  );
  assert.equal(revoked.status, 200);
  assert.equal((await api.request("/api/v1/me", script(latest))).status, 401);
  assert.equal((await api.request("/api/v1/admin/api-tokens", browser(member.cookie))).status, 403);

  // A disabled owner's tokens stop working.
  const disabledOwner = await person("leaver", ["member"]);
  const leaverToken = await create(disabledOwner.cookie, ["profile:read"]);
  await db.user.update({ where: { id: disabledOwner.id }, data: { status: "DISABLED" } });
  assert.equal((await api.request("/api/v1/me", script(leaverToken.token))).status, 401);

  // Expired tokens stop; one expiring within a week is announced once.
  const soon = await create(member.cookie, ["profile:read"], "soon", 3);
  await db.apiToken.update({
    where: { id: writer.item.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(
    (await api.request("/api/v1/notifications/read-all", script(writer.token, "POST", {}))).status,
    401,
  );
  await noticeExpiringTokens(db);
  await noticeExpiringTokens(db);
  const notices = await db.notification.count({
    where: {
      recipientId: member.id,
      topic: "security.api_token_expiring",
      subjectId: soon.item.id,
    },
  });
  assert.equal(notices, 1);

  // A cap on active tokens per person.
  const active = await db.apiToken.count({
    where: { userId: member.id, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  await db.apiToken.createMany({
    data: Array.from({ length: API_TOKENS_PER_USER - active }, (_, i) => ({
      userId: member.id,
      name: `t${i}`,
      prefix: "kwp_fill",
      tokenHash: `fill-${i}`,
      scopes: ["PROFILE_READ" as const],
      expiresAt: new Date(Date.now() + 86_400_000),
    })),
  });
  const overCap = await api.request(
    "/api/v1/me/api-tokens",
    browser(member.cookie, "POST", {
      name: "one more",
      scopes: ["profile:read"],
      expiresInDays: 1,
    }),
  );
  assert.equal(overCap.status, 409);
  assert.equal(await errorOf(overCap), "too_many_tokens");

  // Ended tokens are removed after the history window.
  await db.apiToken.update({
    where: { id: reader.item.id },
    data: { revokedAt: new Date(Date.now() - 40 * 86_400_000) },
  });
  await pruneHistory(db);
  assert.equal(await db.apiToken.count({ where: { id: reader.item.id } }), 0);

  console.log("api-tokens.integration: ok");
} finally {
  await db.$disconnect();
}
