import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { MailFailure, type Mailer, type Message } from "../src/lib/mail.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const sent: Message[] = [];
let reject: string | undefined;
const mailer: Mailer = {
  async send(message) {
    if (reject === message.to) throw new MailFailure("rejected", "Fake rejection");
    sent.push(message);
  },
};
const app = createApp({ db, config, mailer });
async function person(name: string, admin = false) {
  const key = admin ? "admin" : "member";
  return db.user.create({
    data: {
      username: name,
      email: name + "@example.test",
      emailVerifiedAt: new Date(),
      activatedAt: new Date(),
      displayName: name,
      status: "ACTIVE",
      roles: {
        create: [{ role: { connectOrCreate: { where: { key }, create: { key, label: key } } } }],
      },
    },
  });
}
async function browser(userId: string, strongVerified = true, age = 0) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: strongVerified ? "PASSKEY" : "EMAIL",
      strongVerified,
      verifiedAt: new Date(Date.now() - age),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  const call = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    app.request("/api/v1" + path, {
      method,
      headers: { origin: config.PUBLIC_ORIGIN, cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    id: session.id,
    call,
    start: (email: string) => call("/me/email", { email }),
    verify: (code: string) => call("/me/email/verify", { code }),
    pending: async () =>
      (await (await call("/me/email")).json()) as { pending: null | { email: string } },
  };
}
const codeFor = (address: string) => {
  const code = [...sent]
    .reverse()
    .find((m) => m.to === address)
    ?.text.match(/\b\d{8}\b/)?.[0];
  assert.ok(code, "expected a simulated email with an eight-digit code");
  return code;
};
const age = async (userId: string) =>
  db.emailChange.updateMany({
    where: { userId },
    data: { createdAt: new Date(Date.now() - 90_000) },
  });
const target = "new@example.test";
try {
  const owner = await person("account-owner");
  const admin = await person("operator", true);
  const main = await browser(owner.id),
    other = await browser(owner.id),
    staff = await browser(admin.id);
  const stale = await browser(owner.id, true, 600_000),
    weak = await browser(owner.id, false);
  assert.equal((await app.request("/api/v1/me/email")).status, 401);
  assert.equal((await stale.start(target)).status, 403);
  assert.equal((await weak.start(target)).status, 403);
  assert.equal((await main.start(owner.email)).status, 400);
  assert.equal((await main.start(admin.email)).status, 409);
  assert.equal(sent.length, 0);
  const issued = await Promise.all([main.start(target.toUpperCase()), main.start(target)]);
  assert.deepEqual(issued.map((r) => r.status).sort(), [200, 429]);
  assert.equal(sent.length, 1);
  assert.equal((await main.pending()).pending?.email, target);
  assert.equal((await other.pending()).pending, null);
  const code = codeFor(target);
  const record = await db.emailChange.findFirstOrThrow({ where: { userId: owner.id } });
  assert.match(record.codeHash, /^[a-f0-9]{64}$/);
  assert.equal((await other.verify(code)).status, 400);
  assert.equal((await db.emailChange.findUniqueOrThrow({ where: { id: record.id } })).attempts, 0);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).email, owner.email);
  const expiresAt = new Date(Date.now() + 900_000);
  await db.emailChallenge.create({
    data: { userId: owner.id, email: owner.email, purpose: "SIGN_IN", codeHash: "fake", expiresAt },
  });
  await db.mfaChallenge.create({
    data: { userId: owner.id, method: "EMAIL", tokenHash: randomUUID(), expiresAt },
  });
  await db.userInvite.create({
    data: { userId: owner.id, mailedTo: owner.email, tokenHash: randomUUID(), expiresAt },
  });
  const verified = await Promise.all([main.verify(code), main.verify(code)]);
  assert.deepEqual(verified.map((r) => r.status).sort(), [200, 400]);
  const after = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
  assert.equal(after.email, target);
  assert.ok(after.emailVerifiedAt);
  assert.equal((await main.pending()).pending, null);
  assert.equal((await other.call("/me/email")).status, 401);
  assert.equal(await db.session.count({ where: { userId: owner.id, revokedAt: null } }), 1);
  assert.equal(await db.emailChallenge.count({ where: { userId: owner.id, consumedAt: null } }), 0);
  assert.equal(await db.mfaChallenge.count({ where: { userId: owner.id } }), 0);
  assert.equal(await db.userInvite.count({ where: { userId: owner.id, revokedAt: null } }), 0);
  assert.equal(
    await db.notification.count({
      where: { recipientId: owner.id, topic: "security.email_changed" },
    }),
    1,
  );
  assert.deepEqual(
    sent.map((m) => m.to),
    [target, owner.email],
  );
  assert(!sent.at(-1)!.text.includes(target));
  // Even if the administrator sets the address back, an older proof must stay spent.
  await age(owner.id);
  const third = "third@example.test";
  assert.equal((await main.start(third)).status, 200);
  const previous = codeFor(third);
  const direct = (email: string, expected: string) =>
    staff.call(`/admin/users/${owner.id}/email`, { email, expected }, "PUT");
  assert.equal((await direct(owner.email, target)).status, 200);
  assert.equal((await direct(target, owner.email)).status, 200);
  assert.equal((await main.pending()).pending, null);
  assert.equal((await main.verify(previous)).status, 400);
  const administrative = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
  assert.equal(administrative.email, target);
  assert.equal(administrative.emailVerifiedAt, null);
  await age(owner.id);
  reject = third;
  assert.equal((await main.start(third)).status, 502);
  assert.equal((await main.pending()).pending, null);
  reject = undefined;
  await age(owner.id);
  assert.equal((await main.start(third)).status, 200);
  const actual = codeFor(third);
  const wrong = actual === "00000000" ? "11111111" : "00000000";
  for (let n = 0; n < 5; n++) assert.equal((await main.verify(wrong)).status, 400);
  assert.equal((await main.verify(actual)).status, 400);
  assert.equal((await main.pending()).pending, null);
  await age(owner.id);
  assert.equal((await main.start(third)).status, 200);
  await db.emailChange.updateMany({
    where: { userId: owner.id },
    data: { expiresAt: new Date(0) },
  });
  assert.equal((await main.verify(codeFor(third))).status, 400);
  await age(owner.id);
  assert.equal((await main.start(third)).status, 200);
  await person("third");
  assert.equal((await main.verify(codeFor(third))).status, 409);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).email, target);
  const quota = await person("mail-budget"),
    sender = await browser(quota.id);
  for (let n = 0; n < 10; n++) {
    await age(quota.id);
    assert.equal((await sender.start(`mail-${n}@example.test`)).status, 200);
  }
  assert.equal(await db.emailChange.count({ where: { userId: quota.id, consumedAt: null } }), 1);
  await age(quota.id);
  assert.equal((await sender.start("next@example.test")).status, 429);
  assert.equal((await sender.pending()).pending?.email, "mail-9@example.test");
  const counter = await person("budget"),
    limited = await browser(counter.id);
  for (let n = 0; n < 20; n++) assert.equal((await limited.start(admin.email)).status, 409);
  assert.equal((await limited.start("free@example.test")).status, 429);
  const notice = await person("notice"),
    noticeBrowser = await browser(notice.id);
  assert.equal((await noticeBrowser.start("confirmed@example.test")).status, 200);
  reject = notice.email;
  assert.equal((await noticeBrowser.verify(codeFor("confirmed@example.test"))).status, 200);
  assert.equal(
    await db.auditEvent.count({
      where: { targetId: notice.id, action: "user.email.notice", outcome: "failure" },
    }),
    1,
  );
  console.log(
    "Self-service email proof, races, delivery failures and administrator invalidation passed",
  );
} finally {
  await db.$disconnect();
}
