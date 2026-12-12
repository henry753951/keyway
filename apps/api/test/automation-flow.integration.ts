import { testDatabaseUrl } from "./test-database.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { createApp } from "../src/app.ts";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { keyIdOf } from "../src/features/automation/keys.ts";
import { createAccessTokenResolver } from "../src/features/cli-access/tokens.ts";
import { centralSessionBindings, createOidcProvider, createOidcServer } from "../src/idp/oidc.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = testDatabaseUrl();
const issuer = "https://keyway.example.test";
const portalResource = `${issuer}/api`;
const { privateKey: idKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const settings = {
  DATABASE_URL: databaseUrl.href,
  OTP_SECRET: randomBytes(32).toString("hex"),
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [{ ...idKey.export({ format: "jwk" }), kid: "auto" }] }),
  OIDC_CLIENTS_JSON: "[]",
};
const defaults = readConfig(settings);
const config = readConfig({ ...settings, AUTOMATION_ENABLED: "true" });
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "The automation database must be empty");
const sent: string[] = [];
const provider = createOidcProvider(config, db);
const server = createOidcServer(config, db, provider);
const api = createApp({
  db,
  config,
  mailer: {
    async send({ to }) {
      sent.push(to);
    },
  },
  resolveAccessToken: createAccessTokenResolver(
    provider,
    db,
    config,
    centralSessionBindings(config, db),
  ),
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const transportOrigin = "http://127.0.0.1:" + address.port;

const b64url = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("base64url");
for (const key of ["member", "admin"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

/** A person administrator with a cookie session verified `verifiedAgoMs` ago. */
async function adminCookie(name: string, verifiedAgoMs: number, strong = true) {
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@example.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ role: { connect: { key: "admin" } } }] },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      strongVerified: strong,
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - verifiedAgoMs),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return { user, cookie: `${sessionCookieName(issuer)}=${token}` };
}
const admin = await adminCookie("lead", 0);
const weak = await adminCookie("weak", 0, false);
const stale = await adminCookie("stale", 3_600_000);

const call = (
  path: string,
  init: { method?: string; body?: unknown; cookie?: string; bearer?: string },
) =>
  api.request(path, {
    method: init.method ?? "GET",
    headers: {
      origin: issuer,
      "content-type": "application/json",
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

async function oidc(path: string, body: Record<string, string>, origin = transportOrigin) {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-forwarded-proto": "https",
      "x-forwarded-host": new URL(issuer).host,
    },
    body: new URLSearchParams({ client_id: "keyway-cli", ...body }),
  });
}

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  return { raw, encoded: b64url(raw), keyId: keyIdOf(raw), privateKey };
}
const key = keyPair();

/** What `keyway auth login` does with a registered test key: challenge, sign, token grant. */
async function signIn(
  username: string,
  signer: { keyId: string; privateKey: KeyObject },
  tamper: (doc: Record<string, string>) => void = () => {},
) {
  const challenge = (await (
    await call("/api/v1/cli/automation/challenge", {
      method: "POST",
      body: { username, keyId: signer.keyId },
    })
  ).json()) as { challengeId: string; challenge: string };
  const doc: Record<string, string> = {
    type: "keyway.automation-login/1",
    origin: issuer,
    username,
    keyId: signer.keyId,
    challenge: challenge.challenge,
    issuedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  tamper(doc);
  const bytes = Buffer.from(canonicalJson(doc), "utf8");
  const response = await oidc("/token", {
    grant_type: "urn:keyway:params:oauth:grant-type:automation-key",
    challenge_id: challenge.challengeId,
    assertion: b64url(bytes),
    signature: b64url(sign(null, bytes, signer.privateKey)),
    resource: portalResource,
    scope: "openid offline_access",
  });
  return { response, challengeId: challenge.challengeId, bytes };
}

try {
  // ── creation: a person administrator with a recent 確認是你本人 ──
  const create = (body: Record<string, unknown>, cookie = admin.cookie) =>
    call("/api/v1/admin/automation-accounts", { method: "POST", body, cookie });
  const base = {
    username: "e2e-bot",
    displayName: "E2E 測試",
    publicKey: key.encoded,
    keyLabel: "Mac",
  };
  assert.equal(defaults.AUTOMATION_ENABLED, false);
  const disabled = createApp({ db, config: defaults });
  const inactiveId = admin.user.id;
  const root = "/api/v1/admin/automation-accounts";
  for (const [method, path] of [
    ["POST", root],
    ["GET", root + "/" + inactiveId],
    ["PUT", root + "/" + inactiveId + "/key"],
    ["POST", root + "/" + inactiveId + "/revoke"],
    ["POST", "/api/v1/cli/automation/challenge"],
  ] as const) {
    const response = await disabled.request(path, {
      method,
      headers: { cookie: admin.cookie, origin: issuer, "content-type": "application/json" },
      ...(method === "GET" ? {} : { body: "{}" }),
    });
    assert.equal(response.status, 404, path);
  }
  const disabledProvider = createOidcProvider(defaults, db);
  assert.equal(
    (await disabledProvider.Client.find("keyway-cli"))?.grantTypeAllowed(
      "urn:keyway:params:oauth:grant-type:automation-key",
    ),
    false,
  );
  const weakCreate = await create(base, weak.cookie);
  assert.equal(weakCreate.status, 403);
  assert.deepEqual(await weakCreate.json(), { error: "strong_factor_required" });
  const staleCreate = await create(base, stale.cookie);
  assert.equal(staleCreate.status, 403);
  assert.deepEqual(await staleCreate.json(), { error: "recent_login_required" });
  const asAdmin = await create({ ...base, roles: ["member", "admin"] });
  assert.equal(asAdmin.status, 409);
  assert.deepEqual(await asAdmin.json(), { error: "automation_admin_not_allowed" });
  assert.equal((await create({ ...base, publicKey: "A".repeat(42) })).status, 400);
  const created = await create(base);
  assert.equal(created.status, 201);
  const bot = (await created.json()) as Record<string, unknown> & { id: string };
  assert.equal(bot.kind, "AUTOMATION");
  const accountPath = root + "/" + bot.id;
  for (const [method, path, body] of [
    ["GET", accountPath, undefined],
    ["PUT", accountPath + "/key", { publicKey: key.encoded, keyLabel: "Test" }],
    ["POST", accountPath + "/revoke", {}],
  ] as const) {
    const result = await call(path, { method, body, cookie: weak.cookie });
    assert.equal(result.status, 403);
    assert.deepEqual(await result.json(), { error: "strong_factor_required" });
  }
  assert.equal((await call(accountPath, { cookie: admin.cookie })).status, 200);
  assert.equal(bot.status, "ACTIVE");
  assert.equal(bot.email, "e2e-bot@automation.invalid");
  assert.deepEqual(bot.roles, ["member"]);
  assert.equal((await create({ ...base, username: "other-bot" })).status, 409, "key in use");
  // The other administrator is told; the one who created it is not.
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_created", recipientId: stale.user.id },
    }),
    1,
  );
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_created", recipientId: admin.user.id },
    }),
    0,
  );

  // ── challenge: the same shape for an unknown account ──
  const decoy = await call("/api/v1/cli/automation/challenge", {
    method: "POST",
    body: { username: "nobody", keyId: key.keyId },
  });
  assert.equal(decoy.status, 200);
  assert.deepEqual(Object.keys((await decoy.json()) as object).sort(), [
    "challenge",
    "challengeId",
    "expiresAt",
  ]);
  assert.equal(await db.automationChallenge.count(), 0);

  // ── refusals: wrong key, tampered document, replay ──
  const wrong = keyPair();
  const forged = await signIn("e2e-bot", { keyId: key.keyId, privateKey: wrong.privateKey });
  assert.equal(forged.response.status, 400);
  assert.equal(((await forged.response.json()) as { error: string }).error, "invalid_grant");
  const otherOrigin = await signIn("e2e-bot", key, (doc) => {
    doc.origin = "https://evil.test";
  });
  assert.equal(otherOrigin.response.status, 400);
  const old = await signIn("e2e-bot", key, (doc) => {
    doc.issuedAt = new Date(Date.now() - 3600000).toISOString().replace(/\.\d{3}Z$/, "Z");
  });
  assert.equal(old.response.status, 400);
  assert.equal(
    await db.auditEvent.count({ where: { action: "automation.sign_in", outcome: "failure" } }),
    3,
  );

  // ── sign-in: tokens like any CLI login, a 12-hour session with a fresh verification time ──
  const good = await signIn("e2e-bot", key);
  assert.equal(good.response.status, 200, await good.response.clone().text());
  const tokens = (await good.response.json()) as { access_token: string; refresh_token: string };
  assert.ok(tokens.access_token && tokens.refresh_token);
  const replay = await oidc("/token", {
    grant_type: "urn:keyway:params:oauth:grant-type:automation-key",
    challenge_id: good.challengeId,
    assertion: b64url(good.bytes),
    signature: b64url(sign(null, good.bytes, key.privateKey)),
    resource: portalResource,
  });
  assert.equal(replay.status, 400, "a challenge is used once");
  const session = await db.session.findFirstOrThrow({
    where: { userId: bot.id, revokedAt: null },
  });
  assert.equal(session.authMethod, "AUTOMATION_KEY");
  assert.equal(session.strongVerified, false);
  assert.equal(session.acceptsSignInRequests, false);
  const hours = (session.expiresAt.getTime() - Date.now()) / 3_600_000;
  assert.ok(hours > 11.9 && hours <= 12, `12-hour session, got ${hours}`);
  assert.ok(Date.now() - session.verifiedAt.getTime() < 60_000);
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_signed_in", recipientId: admin.user.id },
    }),
    1,
  );

  const me = await call("/api/v1/me", { bearer: tokens.access_token });
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { username: string }).username, "e2e-bot");
  // Never a person's sign-in methods, never a browser session.
  for (const path of ["/api/v1/me/passkeys/options", "/api/v1/me/mfa/totp/setup"]) {
    const refused = await call(path, { method: "POST", body: {}, bearer: tokens.access_token });
    assert.equal(refused.status, 403, path);
    assert.deepEqual(await refused.json(), { error: "cli_not_allowed" });
  }
  const cookieToken = sessionToken();
  await db.session.create({
    data: {
      userId: bot.id,
      tokenHash: sessionDigest(cookieToken),
      authMethod: "EMAIL",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  assert.equal(
    (await call("/api/v1/me", { cookie: `${sessionCookieName(issuer)}=${cookieToken}` })).status,
    401,
  );

  // Refresh works like any CLI sign-in.
  const refreshed = await oidc("/token", {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    resource: portalResource,
  });
  assert.equal(refreshed.status, 200);
  const renewed = (await refreshed.json()) as { access_token: string; refresh_token: string };

  // Simulate a restart with automation turned off, sharing the same storage and issuer.
  // Use a separate session so the key replacement test still exercises valid tokens.
  const beforeDisable = await signIn("e2e-bot", key);
  assert.equal(beforeDisable.response.status, 200);
  const held = (await beforeDisable.response.json()) as {
    access_token: string;
    refresh_token: string;
  };
  assert.equal((await call("/api/v1/me", { bearer: held.access_token })).status, 200);
  const disabledApi = createApp({
    db,
    config: defaults,
    resolveAccessToken: createAccessTokenResolver(
      disabledProvider,
      db,
      defaults,
      centralSessionBindings(defaults, db),
    ),
  });
  const disabledServer = createOidcServer(defaults, db, disabledProvider);
  await new Promise<void>((resolve) => disabledServer.listen(0, "127.0.0.1", resolve));
  try {
    const endpoint = disabledServer.address();
    assert.ok(endpoint && typeof endpoint !== "string");
    const loopback = "http://127.0.0.1:" + endpoint.port;
    assert.equal(
      (
        await disabledApi.request("/api/v1/me", {
          headers: { authorization: "Bearer " + held.access_token },
        })
      ).status,
      401,
    );
    const noRefresh = await oidc(
      "/token",
      { grant_type: "refresh_token", refresh_token: held.refresh_token, resource: portalResource },
      loopback,
    );
    assert.equal(noRefresh.status, 400);
    assert.equal(((await noRefresh.json()) as { error: string }).error, "invalid_grant");
    const noGrant = await oidc(
      "/token",
      { grant_type: "urn:keyway:params:oauth:grant-type:automation-key", resource: portalResource },
      loopback,
    );
    assert.equal(noGrant.status, 400);
    assert.equal(((await noGrant.json()) as { error: string }).error, "unsupported_grant_type");
  } finally {
    await new Promise<void>((resolve, reject) =>
      disabledServer.close((error) => (error ? reject(error) : resolve())),
    );
  }

  // Ordinary person-management routes cannot change, invite or promote a test account.
  for (const [method, suffix, body] of [
    ["PATCH", "", { roles: ["member", "admin"], expectedRoles: ["member"] }],
    ["PUT", "/email", { email: "person@example.test", expected: bot.email }],
    ["POST", "/invite-link", { sendEmail: true }],
  ] as const) {
    const denied = await call("/api/v1/admin/users/" + bot.id + suffix, {
      method,
      cookie: admin.cookie,
      body,
    });
    assert.equal(denied.status, 404);
    assert.deepEqual(await denied.json(), { error: "not_found" });
  }
  const nextKey = keyPair();
  const replace = await call(accountPath + "/key", {
    method: "PUT",
    body: { publicKey: nextKey.encoded, keyLabel: "Next" },
    cookie: admin.cookie,
  });
  assert.equal(replace.status, 200);
  assert.equal((await call("/api/v1/me", { bearer: renewed.access_token })).status, 401);
  assert.equal(
    (
      await oidc("/token", {
        grant_type: "refresh_token",
        refresh_token: renewed.refresh_token,
        resource: portalResource,
      })
    ).status,
    400,
  );
  assert.equal((await signIn("e2e-bot", key)).response.status, 400);
  const again = await signIn("e2e-bot", nextKey);
  assert.equal(again.response.status, 200);
  const botTokens = (await again.response.json()) as {
    access_token: string;
    refresh_token: string;
  };
  const nested = await call("/api/v1/admin/automation-accounts", {
    method: "POST",
    body: { ...base, username: "nested-bot", publicKey: keyPair().encoded },
    bearer: botTokens.access_token,
  });
  assert.equal(nested.status, 403, "an automation account never creates another");

  // ── revocation: one step ends the key, every session and refresh ──
  const revoked = await call(`/api/v1/admin/automation-accounts/${bot.id}/revoke`, {
    method: "POST",
    cookie: admin.cookie,
  });
  assert.equal(revoked.status, 200);
  assert.equal(((await revoked.json()) as { status: string }).status, "DISABLED");
  assert.equal(await db.automationKey.count({ where: { userId: bot.id, revokedAt: null } }), 0);
  assert.equal(await db.session.count({ where: { userId: bot.id, revokedAt: null } }), 0);
  assert.equal((await call("/api/v1/me", { bearer: botTokens.access_token })).status, 401);
  const dead = await oidc("/token", {
    grant_type: "refresh_token",
    refresh_token: botTokens.refresh_token,
    resource: portalResource,
  });
  assert.equal(dead.status, 400);
  assert.equal((await signIn("e2e-bot", nextKey)).response.status, 400);
  assert.equal(
    (
      await call(accountPath + "/key", {
        method: "PUT",
        body: { publicKey: keyPair().encoded, keyLabel: "Another" },
        cookie: admin.cookie,
      })
    ).status,
    404,
  );
  const reactivate = await call(`/api/v1/admin/users/${bot.id}`, {
    method: "PATCH",
    body: { status: "ACTIVE" },
    cookie: admin.cookie,
  });
  assert.equal(reactivate.status, 404, "a revoked automation account stays revoked");
  assert.equal(
    await db.auditEvent.count({ where: { action: "automation.revoke", targetId: bot.id } }),
    1,
  );

  assert.equal(
    await db.notificationDelivery.count({
      where: { notification: { topic: { startsWith: "membership.automation_" } } },
    }),
    0,
  );
  assert.equal(
    await db.notification.count({
      where: { recipientId: stale.user.id, topic: "membership.automation_revoked" },
    }),
    1,
  );
  // No mail ever reached an .invalid address.
  assert.ok(!sent.some((to) => to.endsWith(".invalid")), sent.join(","));
  console.log(
    "Automation accounts: opt-in and strong verification, key sign-in grant with 12-hour sessions, no person methods or cookies, key rotation and inbox notices, one-step revocation.",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.$disconnect();
}
