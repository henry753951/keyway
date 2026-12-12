import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import { codeDigest } from "../src/lib/security.ts";
import { MailFailure, type Mailer, type Message } from "../src/lib/mail.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
const challengeId = randomUUID();

/** A mailer that keeps what it was asked to send; `fail` makes it throw instead. */
function recordingMailer(fail?: unknown) {
  const sent: Message[] = [];
  let attempts = 0;
  const mailer: Mailer = {
    async send(message) {
      attempts++;
      sent.push(message);
      if (fail) throw fail;
    },
  };
  const codeOf = (message: Message | undefined) => /(\d{8})/.exec(message?.text ?? "")?.[1];
  return { sent, mailer, codeOf, attempts: () => attempts };
}
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
const code = "12345678";
const user = await db.user.create({
  data: {
    username: `email-flow-${suffix}`,
    email: `email-flow-${suffix}@keyway.test`,
    displayName: "Email Flow Test",
  },
});
const challenge = await db.emailChallenge.create({
  data: {
    id: challengeId,
    userId: user.id,
    purpose: "SIGN_IN",
    email: user.email,
    codeHash: codeDigest(config.OTP_SECRET, challengeId, code),
    expiresAt: new Date(Date.now() + 600_000),
  },
});
const app = createApp({
  db,
  config,
  mailer: {
    async send() {
      throw new Error("not used");
    },
  },
});

function verify() {
  return app.request("/api/v1/auth/email/verify", {
    method: "POST",
    headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ identity: user.username, code }),
  });
}

try {
  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT email_flow_test_failure CHECK ("authMethod" <> 'EMAIL')`;
  try {
    assert.equal((await verify()).status, 500, "simulated session write failure must fail login");
    assert.equal(
      (await db.emailChallenge.findUniqueOrThrow({ where: { id: challenge.id } })).consumedAt,
      null,
    );
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status, "PENDING");
    assert.equal(await db.session.count({ where: { userId: user.id } }), 0);
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS email_flow_test_failure`;
  }

  const success = await verify();
  assert.equal(success.status, 200);
  assert.ok(success.headers.get("set-cookie"));
  assert.ok(
    (await db.emailChallenge.findUniqueOrThrow({ where: { id: challenge.id } })).consumedAt,
  );
  assert.equal(await db.session.count({ where: { userId: user.id } }), 1);
  assert.equal((await verify()).status, 401, "the same code must not create a second session");
  const verifiedUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.ok(verifiedUser.activatedAt, "the first code sign-in activates the account");
  assert.ok(verifiedUser.emailVerifiedAt, "and proves the address");

  await db.emailChallenge.delete({ where: { id: challenge.id } });
  const recorder = recordingMailer();
  const sent = recorder.sent;
  const startApp = createApp({ db, config, mailer: recorder.mailer });
  const start = () =>
    startApp.request("/api/v1/auth/email/start", {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ identity: user.username }),
    });
  const responses = await Promise.all(Array.from({ length: 8 }, () => start()));
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(sent.length, 1, "concurrent requests must deliver only one code");
  assert.equal(sent[0]!.to, user.email);
  assert.equal(sent[0]!.subject, "Keyway 登入驗證碼");
  assert.ok(recorder.codeOf(sent[0]), "the message carries the code");
  assert.ok(sent[0]!.idempotencyKey, "a retried send is not delivered twice");
  assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 1);
  assert.equal((await start()).status, 200);
  assert.equal(sent.length, 1, "the cooldown must not deliver another code");

  for (const failure of [
    new MailFailure("unknown", "receipt lost"),
    new Error("unclassified transport failure"),
    new MailFailure("rejected", "recipient rejected"),
    new MailFailure("limited", "rate limited"),
  ]) {
    await db.emailChallenge.deleteMany({ where: { userId: user.id } });
    await db.auditEvent.deleteMany({ where: { targetId: user.id } });
    // Each case starts with a fresh per-source budget (it is shared, not per app instance).
    await db.rateLimitBucket.deleteMany({});
    forgetKnownLimits(db);
    const failing = recordingMailer(failure);
    const failureApp = createApp({ db, config, mailer: failing.mailer });
    const request = (path: "start" | "verify", nextCode?: string) =>
      failureApp.request(`/api/v1/auth/email/${path}`, {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ identity: user.username, ...(nextCode && { code: nextCode }) }),
      });
    assert.deepEqual(await (await request("start")).json(), { ok: true });
    assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 1);
    assert.equal((await request("start")).status, 200);
    assert.equal(failing.attempts(), 1, "failed sends must still enforce the cooldown");
    const attemptedCode = failing.codeOf(failing.sent[0])!;
    const delivery = failure instanceof MailFailure ? failure.kind : "unknown";
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { targetId: user.id, action: "auth.email.send" },
    });
    assert.equal(audit.outcome, delivery === "unknown" ? "unknown" : "failure");
    assert.deepEqual(audit.detail, { delivery });
    const recorded = await db.emailChallenge.findFirstOrThrow({ where: { userId: user.id } });
    assert.equal(recorded.consumedAt !== null, delivery !== "unknown");
    assert.ok(recorded.expiresAt.getTime() - recorded.createdAt.getTime() <= 600_000);
    assert.equal(
      (await request("verify", attemptedCode)).status,
      delivery === "unknown" ? 200 : 401,
      "a possibly delivered code remains usable; definitely rejected codes do not",
    );
    assert.equal((await request("verify", attemptedCode)).status, 401);
    for (let count = 1; count < 10; count++) {
      await db.emailChallenge.updateMany({
        where: { userId: user.id },
        data: { createdAt: new Date(Date.now() - 61_000) },
      });
      assert.equal((await request("start")).status, 200);
    }
    await db.emailChallenge.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
    assert.equal((await request("start")).status, 200);
    assert.equal(failing.attempts(), 10, "failed sends must still enforce the daily quota");
    assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 10);
  }

  await db.emailChallenge.deleteMany({ where: { userId: user.id } });
  await db.emailChallenge.create({
    data: {
      id: challengeId,
      userId: user.id,
      purpose: "SIGN_IN",
      email: user.email,
      codeHash: codeDigest(config.OTP_SECRET, challengeId, code),
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(Date.now() - 61_000),
    },
  });
  await start();
  const newestCode = recorder.codeOf(sent.at(-1));
  assert.ok(newestCode);
  assert.equal(
    (
      await startApp.request("/api/v1/auth/email/verify", {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ identity: user.username, code: newestCode }),
      })
    ).status,
    200,
  );
  assert.equal(
    (await verify()).status,
    401,
    "consuming the newest code must not revive an older code",
  );
  // Mail off: the feature reports itself off and its routes refuse.
  const off = createApp({ db, config, mailer: null });
  assert.deepEqual(await (await off.request("/api/v1/auth/email")).json(), {
    enabled: false,
    siteKey: null,
  });
  // Turnstile is off without its keys: no human check.
  assert.deepEqual(await (await startApp.request("/api/v1/auth/email")).json(), {
    enabled: true,
    siteKey: null,
  });
  assert.equal(
    (
      await off.request("/api/v1/auth/email/start", {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ identity: user.username }),
      })
    ).status,
    404,
  );

  // Re-verification by a code to the account's own address.
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      verifiedAt: new Date(Date.now() - 3_600_000),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const signedIn = (target: ReturnType<typeof createApp>, path: string, body?: unknown) =>
    target.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const status = (await (await signedIn(startApp, "/me/reauth")).json()) as { emailCode: boolean };
  assert.equal(status.emailCode, true);
  assert.equal(
    ((await (await signedIn(off, "/me/reauth")).json()) as { emailCode: boolean }).emailCode,
    false,
  );
  assert.equal((await signedIn(off, "/me/reauth/email/start", {})).status, 404);
  const before = sent.length;
  assert.equal((await signedIn(startApp, "/me/reauth/email/start", {})).status, 200);
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1)!.subject, "Keyway 身分確認碼");
  const reauthCode = recorder.codeOf(sent.at(-1))!;
  assert.equal(
    (
      await signedIn(startApp, "/me/reauth/email/verify", {
        code: reauthCode === "00000000" ? "11111111" : "00000000",
      })
    ).status,
    400,
  );
  assert.equal(
    (await signedIn(startApp, "/me/reauth/email/verify", { code: reauthCode })).status,
    200,
  );
  assert.ok(
    (await db.session.findUniqueOrThrow({ where: { id: session.id } })).verifiedAt.getTime() >
      Date.now() - 60_000,
    "the session counts as recently verified",
  );
  assert.equal(
    (await signedIn(startApp, "/me/reauth/email/verify", { code: reauthCode })).status,
    400,
    "a re-verification code works once",
  );
  // A sign-in code is not a re-verification code.
  assert.equal(
    (await db.emailChallenge.findFirstOrThrow({ where: { userId: user.id, purpose: "REAUTH" } }))
      .consumedAt !== null,
    true,
  );

  process.stdout.write(
    "Email login rollback, one-time code, concurrent cooldown, failed-send quotas and receipt loss verified.\n",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { targetId: user.id } });
  await db.session.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
