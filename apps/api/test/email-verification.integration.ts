import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import type { Mailer, Message } from "../src/lib/mail.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { consumeInvite, findInvite } from "../src/features/invites/invites.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Activation and a verified address are separate: only a code or a mailed link verifies, and an
// administrator changing the address clears it again.
const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
const admin = await db.user.create({
  data: {
    username: `verify-admin-${suffix}`,
    email: `verify-admin-${suffix}@keyway.test`,
    displayName: "Verify Admin",
    status: "ACTIVE",
    activatedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});
const session = async (verifiedAt: Date) => {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: admin.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
};
const fresh = await session(new Date());
const stale = await session(new Date(Date.now() - 3_600_000));

const sent: Message[] = [];
const mailer: Mailer = {
  async send(message) {
    sent.push(message);
  },
};
const app = createApp({ db, config, mailer });
const call = (method: string, path: string, body: unknown, cookie = fresh) =>
  app.request(`/api/v1${path}`, {
    method,
    headers: { origin: config.PUBLIC_ORIGIN, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const create = async (name: string, sendEmail: boolean) => {
  const response = await call("POST", "/admin/users", {
    username: `${name}-${suffix}`,
    email: `${name}-${suffix}@keyway.test`,
    displayName: name,
    roles: ["member"],
    sendEmail,
  });
  assert.equal(response.status, 201);
  return (await response.json()) as { id: string; email: string; inviteLink: { url: string } };
};
const accept = async (url: string) => {
  const invite = await findInvite(db, new URL(url).pathname.split("/").at(-1)!);
  assert.ok(invite, "the link is open");
  return db.$transaction((tx) =>
    consumeInvite(tx, { inviteId: invite.id, userId: invite.userId, method: "passkey" }),
  );
};
const user = (id: string) => db.user.findUniqueOrThrow({ where: { id } });

try {
  // A link copied by hand activates the account but proves nothing about the address.
  const copied = await create("copied", false);
  assert.equal(await accept(copied.inviteLink.url), true);
  assert.ok((await user(copied.id)).activatedAt);
  assert.equal((await user(copied.id)).emailVerifiedAt, null);

  // A mailed link proves the mailbox it went to.
  const mailed = await create("mailed", true);
  assert.equal(await accept(mailed.inviteLink.url), true);
  assert.ok((await user(mailed.id)).activatedAt);
  assert.ok((await user(mailed.id)).emailVerifiedAt);

  // The admin list shows it.
  const list = await app.request(`/api/v1/admin/users?query=mailed-${suffix}`, {
    headers: { cookie: fresh },
  });
  const page = (await list.json()) as { items: { id: string; emailVerified: boolean }[] };
  assert.equal(page.items.find((item) => item.id === mailed.id)?.emailVerified, true);

  // Changing the address: a recent sign-in, the address the page showed, and a free address.
  const change = (email: string, expected: string, cookie = fresh) =>
    call("PUT", `/admin/users/${mailed.id}/email`, { email, expected }, cookie);
  const next = `moved-${suffix}@keyway.test`;
  assert.equal((await change(next, mailed.email, stale)).status, 403);
  assert.equal((await change(next, `other-${suffix}@keyway.test`)).status, 409);
  assert.equal((await change(admin.email, mailed.email)).status, 409);
  assert.equal((await change(mailed.email, mailed.email)).status, 400);

  // A pending account with a link mailed to the old address.
  const pending = await create("pending", true);
  sent.length = 0;
  const moved = await call("PUT", `/admin/users/${pending.id}/email`, {
    email: `pending-new-${suffix}@keyway.test`,
    expected: pending.email,
  });
  assert.equal(moved.status, 200);
  assert.equal(((await moved.json()) as { emailVerified: boolean }).emailVerified, false);
  // The old mailbox can no longer finish the setup, and it is told.
  assert.equal(
    await findInvite(db, new URL(pending.inviteLink.url).pathname.split("/").at(-1)!),
    null,
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, pending.email);
  assert.ok(
    !sent[0]!.text.includes(`pending-new-${suffix}@keyway.test`),
    "the new address is masked",
  );

  sent.length = 0;
  const changed = await change(next, mailed.email);
  assert.equal(changed.status, 200);
  const after = await user(mailed.id);
  assert.equal(after.email, next);
  assert.equal(after.emailVerifiedAt, null, "a new address is not verified");
  assert.ok(after.activatedAt, "the account stays active");
  assert.deepEqual(
    sent.map((message) => message.to),
    [mailed.email],
    "only notify the old address, never require confirmation from the new one",
  );
  assert.equal(
    await db.notification.count({
      where: { recipientId: mailed.id, topic: "security.email_changed" },
    }),
    1,
  );
  assert.equal(
    await db.auditEvent.count({ where: { action: "user.email.change", targetId: mailed.id } }),
    1,
  );
  console.log("email verification flow passed");
} finally {
  await db.$disconnect();
}
