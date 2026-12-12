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
const suffix = randomUUID().slice(0, 8);
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
const admin = await db.user.create({
  data: {
    username: `invite-admin-${suffix}`,
    email: `invite-admin-${suffix}@keyway.test`,
    displayName: "Invite Admin",
    status: "ACTIVE",
    activatedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});
const token = sessionToken();
await db.session.create({
  data: {
    userId: admin.id,
    tokenHash: sessionDigest(token),
    authMethod: "INVITE",
    expiresAt: new Date(Date.now() + 600_000),
  },
});

const sent: Message[] = [];
let failure: unknown = null;
const mailer: Mailer = {
  async send(message) {
    if (failure) throw failure;
    sent.push(message);
  },
};
const withMail = createApp({ db, config, mailer });
const withoutMail = createApp({ db, config, mailer: null });
const call = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
  app.request(`/api/v1${path}`, {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const newUser = (name: string, sendEmail?: boolean) => ({
  username: `${name}-${suffix}`,
  email: `${name}-${suffix}@keyway.test`,
  displayName: `${name} person`,
  roles: ["member"],
  ...(sendEmail === undefined ? {} : { sendEmail }),
});
type Created = { id: string; inviteLink: { url: string; emailed: string | null } };

try {
  // Without mail, asking to send is refused before anything is created.
  assert.equal((await call(withoutMail, "/admin/users", newUser("refused", true))).status, 400);
  assert.equal(await db.user.count({ where: { username: `refused-${suffix}` } }), 0);

  // Not asked: nothing is sent, the link is still returned to copy.
  const quiet = (await (await call(withMail, "/admin/users", newUser("quiet"))).json()) as Created;
  assert.equal(quiet.inviteLink.emailed, null);
  assert.equal(sent.length, 0);

  // Asked: the link goes to the new address, after the account exists.
  const mailed = await call(withMail, "/admin/users", newUser("mailed", true));
  assert.equal(mailed.status, 201);
  const created = (await mailed.json()) as Created;
  assert.equal(created.inviteLink.emailed, "sent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, `mailed-${suffix}@keyway.test`);
  assert.equal(sent[0]!.subject, "你的 Keyway 帳號邀請");
  assert.ok(sent[0]!.text.includes(created.inviteLink.url), "the message carries the link");
  assert.ok(sent[0]!.text.includes("7 天內有效"));

  // A new link: no body keeps the old behaviour, sendEmail mails the new one.
  const plain = await call(withMail, `/admin/users/${created.id}/invite-link`);
  assert.equal(plain.status, 200);
  assert.equal(((await plain.json()) as { emailed: string | null }).emailed, null);
  assert.equal(sent.length, 1);
  const resent = await call(withMail, `/admin/users/${created.id}/invite-link`, {
    sendEmail: true,
  });
  const link = (await resent.json()) as { url: string; emailed: string };
  assert.equal(link.emailed, "sent");
  assert.ok(sent[1]!.text.includes(link.url));
  assert.equal(
    (await call(withoutMail, `/admin/users/${created.id}/invite-link`, { sendEmail: true })).status,
    400,
  );

  // A failed send keeps the link valid and is audited without it.
  failure = new MailFailure("rejected", "recipient rejected");
  const failed = (await (
    await call(withMail, `/admin/users/${created.id}/invite-link`, { sendEmail: true })
  ).json()) as { url: string; emailed: string };
  assert.equal(failed.emailed, "failed");
  const opened = await withMail.request(
    `/api/v1/invite/${new URL(failed.url).pathname.split("/").at(-1)}`,
  );
  assert.equal(opened.status, 200, "the link still opens");
  const audit = await db.auditEvent.findFirstOrThrow({
    where: { targetId: created.id, action: "user.invite_email" },
  });
  assert.equal(audit.outcome, "failure");
  assert.deepEqual(audit.detail, { delivery: "rejected", purpose: "ACTIVATE" });
  assert.ok(!JSON.stringify(audit).includes(failed.url));
  process.stdout.write(
    "Invite links mailed on request, refused without mail, failures kept usable.\n",
  );
} finally {
  await db.$disconnect();
}
