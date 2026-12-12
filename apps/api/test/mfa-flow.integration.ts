// Authenticator (TOTP), recovery codes and the second sign-in step, against the local test
// database. Run: scripts/test-integration.sh mfa-flow
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { createApp } from "../src/app.ts";
import { prepareSignIn } from "../src/features/auth/sign-in.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import type { OAuthProvider, ProviderKey } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
});
const origin = "http://localhost:5174";
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "MFA integration requires an empty isolated user database");
const oauthStateHashes: string[] = [];
const notices: string[] = [];
const githubId = `8${Date.now()}`;
const fakeGitHub: OAuthProvider = {
  key: "github",
  async authorizationUrl(state) {
    return new URL(`https://github.test/authorize?state=${state}`);
  },
  async profileFromCallback() {
    return { id: githubId, username: "mfa-gh" };
  },
};
// Security notices go through the notification outbox; a pass "pushes" them to this list.
const deliverMail = () =>
  deliverNotifications(db, {
    channels: {
      PUSH: {
        respectsQuietHours: true,
        send: async (recipient) => {
          notices.push(recipient.id);
          return { status: "sent" };
        },
      },
    },
  });
const app = createApp({
  db,
  config,
  oauthProviders: new Map<ProviderKey, OAuthProvider>([["github", fakeGitHub]]),
});

const sessionCookie = sessionCookieName(config.PUBLIC_ORIGIN);
const suffix = randomUUID().slice(0, 8);
const users: string[] = [];
const cookieOf = (response: Response, name: string) =>
  new RegExp(`${name}=([^;]+)`).exec(response.headers.get("set-cookie") ?? "")?.[1];
const post = (path: string, cookie: string, body?: object) =>
  app.request(path, {
    method: "POST",
    headers: { origin, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

async function member(name: string, role?: "admin") {
  const user = await db.user.create({
    data: {
      username: `mfa-${name}-${suffix}`,
      email: `mfa-${name}-${suffix}@keyway.test`,
      displayName: `MFA ${name}`,
      status: "ACTIVE",
      activatedAt: new Date(),
      ...(role
        ? {
            roles: {
              create: {
                role: {
                  connectOrCreate: { where: { key: role }, create: { key: role, label: role } },
                },
              },
            },
          }
        : {}),
    },
  });
  users.push(user.id);
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      strongVerified: true,
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { user, cookie: `${sessionCookie}=${token}` };
}

/** A non-Passkey first factor (as after GitHub sign-in): Keyway asks for the second step. */
async function emailFirstFactor(identity: string) {
  const user = await db.user.findUniqueOrThrow({ where: { email: identity } });
  const signIn = await db.$transaction((tx) =>
    prepareSignIn(tx, {
      userId: user.id,
      method: "GITHUB",
      meta: { userAgent: null, ipAddress: null },
    }),
  );
  return new Response(null, {
    status: signIn.kind === "mfa" ? 202 : 200,
    headers: {
      "set-cookie": `${signIn.kind === "mfa" ? "keyway_mfa" : sessionCookie}=${signIn.token}`,
    },
  });
}

try {
  const alice = await member("alice");
  const admin = await member("admin", "admin");

  // Setup: a seed, then a first code confirms it and returns ten recovery codes once.
  const setup = await post("/api/v1/me/mfa/totp/setup", alice.cookie);
  assert.equal(setup.status, 200);
  const { secret, uri } = (await setup.json()) as { secret: string; uri: string };
  assert.match(uri, /^otpauth:\/\/totp\//);
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const wrongConfirm = await post("/api/v1/me/mfa/totp/confirm", alice.cookie, { code: "000000" });
  assert.equal(wrongConfirm.status, 400);
  const confirm = await post("/api/v1/me/mfa/totp/confirm", alice.cookie, {
    code: totp.generate(),
  });
  assert.equal(confirm.status, 200);
  const { codes } = (await confirm.json()) as { codes: string[] };
  assert.equal(codes.length, 10);
  const stored = await db.totpCredential.findUniqueOrThrow({ where: { userId: alice.user.id } });
  assert.equal(stored.secretCiphertext.includes(secret), false);
  assert.ok(stored.lastUsedStep !== null);
  const confirmedCode = totp.generate({ timestamp: stored.lastUsedStep * 30_000 });
  const next = totp.generate({ timestamp: (stored.lastUsedStep + 1) * 30_000 });

  // Session insertion failure must preserve both the recovery code and pending challenge.
  const failedFirst = await emailFirstFactor(alice.user.email);
  assert.equal(failedFirst.status, 202);
  const failedToken = cookieOf(failedFirst, "keyway_mfa");
  assert.ok(failedToken);
  const failedCookie = `keyway_mfa=${failedToken}`;
  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT mfa_flow_test_failure CHECK ("authMethod" <> 'GITHUB') NOT VALID`;
  try {
    for (const body of [{ recoveryCode: codes[9]! }, { code: next }]) {
      const failed = await post("/api/v1/auth/mfa/verify", failedCookie, body);
      assert.equal(failed.status, 500);
      assert.equal(cookieOf(failed, sessionCookie), undefined);
      assert.equal(
        await db.recoveryCode.count({ where: { userId: alice.user.id, usedAt: null } }),
        10,
      );
      assert.equal(
        (await db.totpCredential.findUniqueOrThrow({ where: { userId: alice.user.id } }))
          .lastUsedStep,
        stored.lastUsedStep,
      );
      assert.equal(
        (
          await db.mfaChallenge.findUniqueOrThrow({
            where: { tokenHash: sessionDigest(failedToken) },
          })
        ).consumedAt,
        null,
      );
    }
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS mfa_flow_test_failure`;
  }
  const retried = await post("/api/v1/auth/mfa/verify", failedCookie, { recoveryCode: codes[9]! });
  assert.equal(retried.status, 200);
  assert.ok(cookieOf(retried, sessionCookie));
  assert.equal(
    (
      await db.session.findUniqueOrThrow({
        where: { tokenHash: sessionDigest(cookieOf(retried, sessionCookie)!) },
      })
    ).strongVerified,
    false,
  );

  // Email sign-in now stops for the second step: no session cookie yet.
  const first = await emailFirstFactor(alice.user.email);
  assert.equal(first.status, 202);
  assert.equal(cookieOf(first, sessionCookie), undefined);
  const mfaCookie = `keyway_mfa=${cookieOf(first, "keyway_mfa")}`;

  // The code used for confirmation cannot be reused; a code from the next step works.
  const replay = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: confirmedCode });
  assert.equal(replay.status, 401);
  const verified = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: next });
  assert.equal(verified.status, 200);
  assert.ok(cookieOf(verified, sessionCookie));
  assert.equal(
    (
      await db.session.findUniqueOrThrow({
        where: { tokenHash: sessionDigest(cookieOf(verified, sessionCookie)!) },
      })
    ).strongVerified,
    true,
  );
  // The challenge is spent.
  const again = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: next });
  assert.equal(again.status, 401);

  // A recovery code works once, in any case and spacing. Email has a 60-second resend limit,
  // so GitHub provides the next first factors.
  await db.externalIdentity.create({
    data: {
      userId: alice.user.id,
      provider: "GITHUB",
      providerUserId: githubId,
      username: "mfa-gh",
    },
  });
  const githubLogin = async () => {
    const start = await post("/api/v1/auth/oauth/github/start", "", { purpose: "login" });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
    assert.ok(state);
    oauthStateHashes.push(sessionDigest(state));
    const stateCookie = cookieOf(start, "keyway_oauth");
    return app.request(`/api/v1/auth/oauth/github/callback?code=x&state=${state}`, {
      headers: { cookie: `keyway_oauth=${stateCookie}` },
    });
  };
  const viaGitHub = await githubLogin();
  assert.equal(new URL(viaGitHub.headers.get("location")!).searchParams.get("mfa"), "required");
  assert.equal(cookieOf(viaGitHub, sessionCookie), undefined);
  const githubMfa = `keyway_mfa=${cookieOf(viaGitHub, "keyway_mfa")}`;
  const recovered = await post("/api/v1/auth/mfa/verify", githubMfa, {
    recoveryCode: codes[0]!.toUpperCase().replace("-", " "),
  });
  assert.equal(recovered.status, 200);
  const reused = await githubLogin();
  const reusedMfa = `keyway_mfa=${cookieOf(reused, "keyway_mfa")}`;
  const reuse = await post("/api/v1/auth/mfa/verify", reusedMfa, { recoveryCode: codes[0]! });
  assert.equal(reuse.status, 401);

  // Five wrong attempts lock that pending sign-in.
  for (let attempt = 0; attempt < 4; attempt++)
    assert.equal(
      (await post("/api/v1/auth/mfa/verify", reusedMfa, { code: "000000" })).status,
      401,
    );
  const locked = await post("/api/v1/auth/mfa/verify", reusedMfa, { recoveryCode: codes[1]! });
  assert.equal(locked.status, 429);

  const concurrentLogin = await githubLogin();
  const concurrentCookie = `keyway_mfa=${cookieOf(concurrentLogin, "keyway_mfa")}`;
  const sessionsBefore = await db.session.count({ where: { userId: alice.user.id } });
  const concurrent = await Promise.all(
    [7, 8].map((index) =>
      post("/api/v1/auth/mfa/verify", concurrentCookie, { recoveryCode: codes[index]! }),
    ),
  );
  assert.equal(concurrent.filter((response) => response.status === 200).length, 1);
  assert.ok(concurrent.every((response) => [200, 401, 429].includes(response.status)));
  assert.equal(await db.session.count({ where: { userId: alice.user.id } }), sessionsBefore + 1);
  assert.equal(await db.recoveryCode.count({ where: { userId: alice.user.id, usedAt: null } }), 7);

  const status = await app.request("/api/v1/me/mfa", { headers: { cookie: alice.cookie } });
  assert.deepEqual(
    { ...((await status.json()) as object), confirmedAt: undefined },
    { available: true, totpEnabled: true, confirmedAt: undefined, recoveryCodesRemaining: 7 },
  );

  // New first factors cannot bypass the per-account budget.
  await db.rateLimitBucket.update({
    where: { key: "signin-mfa-failure:" + alice.user.id },
    data: { count: 10 },
  });
  const lockedLogin = await githubLogin();
  const lockedCookie = "keyway_mfa=" + cookieOf(lockedLogin, "keyway_mfa");
  assert.equal(
    (await post("/api/v1/auth/mfa/verify", lockedCookie, { recoveryCode: codes[1]! })).status,
    429,
  );
  assert.equal(await db.recoveryCode.count({ where: { userId: alice.user.id, usedAt: null } }), 7);
  // An administrator resets it: authenticator and codes gone, every session ended, notice sent.
  await db.notificationPreference.create({
    data: { userId: alice.user.id, category: "security", channel: "PUSH", enabled: true },
  });
  const view = await app.request(`/api/v1/admin/users/${alice.user.id}/security`, {
    headers: { cookie: admin.cookie },
  });
  assert.equal(((await view.json()) as { totpEnabled: boolean }).totpEnabled, true);
  const reset = await post(`/api/v1/admin/users/${alice.user.id}/mfa/reset`, admin.cookie, {
    reason: "遺失手機",
  });
  assert.equal(reset.status, 200);
  assert.equal(await db.totpCredential.count({ where: { userId: alice.user.id } }), 0);
  assert.equal(await db.session.count({ where: { userId: alice.user.id, revokedAt: null } }), 0);
  assert.equal(notices.length, 0, "nothing is pushed inside the reset transaction");
  await deliverMail();
  assert.ok(notices.includes(alice.user.id));
  assert.ok(
    await db.notification.count({
      where: {
        recipientId: alice.user.id,
        topic: "security.mfa_changed",
        data: { path: ["change"], equals: "admin_reset" },
      },
    }),
  );
  const forbidden = await post(`/api/v1/admin/users/${admin.user.id}/mfa/reset`, alice.cookie, {
    reason: "no",
  });
  assert.equal(forbidden.status, 401);

  // Switching the first factor must not escape required re-enrollment.
  const plain = await githubLogin();
  assert.ok(cookieOf(plain, sessionCookie));
  const recoveryCookie = `${sessionCookie}=${cookieOf(plain, sessionCookie)}`;
  const recoveryMe = await app.request("/api/v1/me", { headers: { cookie: recoveryCookie } });
  assert.equal(((await recoveryMe.json()) as { recoveryRequired: boolean }).recoveryRequired, true);
  assert.equal(
    (await app.request("/api/v1/me/sessions", { headers: { cookie: recoveryCookie } })).status,
    401,
  );

  console.log(
    "MFA flow passed: setup, confirm, rollback, retry, replay, concurrent recovery, lockout, admin reset",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.oAuthState.deleteMany({ where: { stateHash: { in: oauthStateHashes } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
