import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { encryptSecret, newTotpSecret } from "../src/lib/mfa.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { centralSessionActive } from "../src/idp/oidc-adapter.ts";
import { createSession, prepareSignIn } from "../src/features/auth/sign-in.ts";

// Manual security regression: mise exec -- node apps/api/test/mfa-reset.security.mjs
// Exercises restriction, re-enrollment and fresh sign-in without real mail delivery.
const url = new URL(process.env.DATABASE_URL ?? "");
assert.equal(url.host, "127.0.0.1:55432", "Use the dedicated local test container");
url.pathname = "/keyway_role_flow_test";
const db = createDb(url.href);
const encryptionKey = randomBytes(32);
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "https://keyway.audit.invalid",
  OTP_SECRET: randomBytes(32).toString("hex"),
  MFA_ENCRYPTION_KEY: encryptionKey.toString("base64"),
});
const users = [];
let emailCode;
const app = createApp({
  db,
  config,
  mailer: {
    async sendCode(_to, code) {
      emailCode = code;
    },
    async sendNotice() {},
  },
});
const call = (path, body, cookie = "") =>
  app.request(`/api/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin: config.PUBLIC_ORIGIN, cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

try {
  assert.equal(await db.user.count(), 0, "Refuse a populated test database");
  await db.role.upsert({
    where: { key: "admin" },
    create: { key: "admin", label: "Admin" },
    update: {},
  });
  for (let index = 0; index < 2; index++) {
    const suffix = randomUUID();
    users.push(
      await db.user.create({
        data: {
          username: `audit-${suffix}`,
          email: `audit-${suffix}@example.test`,
          displayName: "Security audit fixture",
          status: "ACTIVE",
          activatedAt: new Date(),
          roles: { create: { role: { connect: { key: "admin" } } } },
        },
      }),
    );
  }
  const [operator, target] = users;
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: operator.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const operatorCookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  await db.totpCredential.create({
    data: {
      userId: target.id,
      secretCiphertext: encryptSecret(encryptionKey, newTotpSecret()),
      confirmedAt: new Date(),
    },
  });
  await call("/auth/email/start", { identity: target.username });
  assert.equal(
    (await call("/auth/email/verify", { identity: target.username, code: emailCode })).status,
    202,
  );
  assert.equal(
    (
      await call(
        `/admin/users/${target.id}/mfa/reset`,
        { reason: "Isolated security audit" },
        operatorCookie,
      )
    ).status,
    200,
  );
  // Advance only this synthetic account's email cooldown; no real delivery or waiting.
  await db.emailChallenge.updateMany({
    where: { userId: target.id },
    data: { createdAt: new Date(Date.now() - 61000) },
  });
  await call("/auth/email/start", { identity: target.username });
  const signIn = await call("/auth/email/verify", { identity: target.username, code: emailCode });
  const targetCookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  const adminRead = await call("/admin/users", undefined, targetCookie);
  console.log(
    JSON.stringify({
      beforeReset: "MFA required",
      afterResetSignIn: signIn.status,
      afterResetAdminApi: adminRead.status,
    }),
  );
  assert.equal(
    adminRead.status,
    401,
    "Email-only recovery must not restore full administrator access before required re-enrollment",
  );
  const recoveryMe = await (await call("/me", undefined, targetCookie)).json();
  assert.equal(recoveryMe.recoveryRequired, true);
  assert.deepEqual(recoveryMe.roles, []);
  for (const path of ["/me/passkeys", "/me/sessions", "/me/identities"]) {
    assert.equal((await call(path, undefined, targetCookie)).status, 401, path);
  }
  const recoverySession = await db.session.findUniqueOrThrow({
    where: { tokenHash: sessionDigest(targetCookie.split("=")[1]) },
  });
  assert.equal(recoverySession.recoveryOnly, true);
  assert.ok(recoverySession.expiresAt.getTime() - Date.now() <= 300_000);
  const bindings = {
    async find() {
      return { sessionId: recoverySession.id };
    },
  };
  assert.equal(await centralSessionActive(db, bindings, "audit-grant", target.id), false);
  const alternateToken = await db.$transaction((tx) =>
    createSession(tx, {
      userId: target.id,
      method: "GITHUB",
      meta: { userAgent: null, ipAddress: null },
    }),
  );
  const alternateCookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${alternateToken}`;
  assert.equal((await call("/admin/users", undefined, alternateCookie)).status, 401);
  assert.equal((await call("/me/mfa/totp/disable", {}, targetCookie)).status, 401);
  const setupResponse = await call("/me/mfa/totp/setup", {}, targetCookie);
  assert.equal(setupResponse.status, 200);
  const setup = await setupResponse.json();
  const code = new TOTP({
    secret: Secret.fromBase32(setup.secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  }).generate();
  const confirmed = await call("/me/mfa/totp/confirm", { code }, targetCookie);
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).codes.length, 10);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: target.id } })).mfaRecoveryRequired,
    false,
  );
  assert.equal(
    (await call("/admin/users", undefined, targetCookie)).status,
    401,
    "Recovery session cannot become a full session",
  );
  assert.equal(
    (await call("/me", undefined, alternateCookie)).status,
    401,
    "Other recovery sessions were revoked",
  );
  assert.equal(await centralSessionActive(db, bindings, "audit-grant", target.id), false);
  assert.equal(
    (await call("/me/mfa/totp/setup", {}, targetCookie)).status,
    409,
    "Setup cannot replace a confirmed credential",
  );
  const freshEmail = await db.$transaction((tx) =>
    prepareSignIn(tx, {
      userId: target.id,
      method: "EMAIL",
      meta: { userAgent: null, ipAddress: null },
    }),
  );
  assert.equal(freshEmail.kind, "mfa", "Fresh email login requires the re-enrolled authenticator");
  const fullToken = await db.$transaction((tx) =>
    createSession(tx, {
      userId: target.id,
      method: "PASSKEY",
      meta: { userAgent: null, ipAddress: null },
    }),
  );
  assert.equal(
    (
      await call(
        "/admin/users",
        undefined,
        `${sessionCookieName(config.PUBLIC_ORIGIN)}=${fullToken}`,
      )
    ).status,
    200,
  );
  console.log(
    "Recovery stays restricted through re-enrollment; a fresh verified sign-in restores access.",
  );
} finally {
  const ids = users.map((user) => user.id);
  await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
