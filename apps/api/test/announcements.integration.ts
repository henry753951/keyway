import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { postLimits } from "../src/features/announcements/service.ts";
import { catalog } from "../src/features/notifications/catalog.ts";
import type { ChannelAdapter, OutgoingMessage } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { deliverAnnouncementEmails } from "../src/features/announcements/email.ts";
import { MailFailure, type Message, type Mailer } from "../src/lib/mail.ts";
import { hitsSoFar } from "../src/lib/rate-limit.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// 公告: audience, visibility, push, read state, editing, deletion and the posting limits.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Announcements database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
// Only explicit requests may enqueue mail. This fake never connects to a provider.
const mailed: Message[] = [];
const mailer: Mailer = {
  async send(message) {
    mailed.push(message);
  },
};
const api = createApp({ db, config, mailer });
const hour = 3_600_000;
const everyone = { all: true, roleIds: [], userIds: [] };

async function person(name: string, roles: string[] = ["member"]) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@keyway.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
      // Joined a while ago, so earlier posts in this test count as unread.
      createdAt: new Date(Date.now() - 48 * hour),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + hour),
    },
  });
  return { ...user, token };
}

const call = async (
  path: string,
  { token, method = "GET", body }: { token?: string; method?: string; body?: unknown } = {},
) => {
  const response = await api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      ...(token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: response.status,
    headers: response.headers,
    json: (await response.json()) as Record<string, any>,
  };
};

const post = (token: string, body: Record<string, unknown>) =>
  call("/announcements", {
    token,
    method: "POST",
    body: { title: "測試", body: "內容 [連結](https://example.test)", ...body },
  });

/** A push channel that records what it was asked to send. */
function recorder() {
  const sent: { to: string; message: OutgoingMessage }[] = [];
  const adapter: ChannelAdapter = {
    respectsQuietHours: false,
    async send(recipient, message) {
      sent.push({ to: recipient.id, message });
      return { status: "sent" };
    },
  };
  return { adapter, sent };
}

try {
  const admin = await person("ann-admin", ["admin", "member"]);
  const alice = await person("ann-alice");
  const bob = await person("ann-bob");
  const carol = await person("ann-carol");
  // Signed in, but no role: reads what is addressed to everyone, cannot post.
  const outsider = await person("ann-outsider", []);
  const team = await db.role.create({ data: { key: "imaging", label: "影像組" } });
  await db.userRole.create({ data: { userId: bob.id, roleId: team.id } });
  // Bob turns 公告 push off; everyone in this test has one push device.
  await db.notificationPreference.create({
    data: { userId: bob.id, category: "announcements", channel: "PUSH", enabled: false },
  });
  for (const who of [admin, alice, bob, carol, outsider])
    await db.pushSubscription.create({
      data: {
        userId: who.id,
        endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
        p256dh: "p256dh",
        auth: "auth",
        label: who.username,
      },
    });

  // ── Who may post, and what only administrators may choose ──
  assert.equal((await post(outsider.token, { audience: everyone })).status, 403);
  assert.equal((await call("/announcements/options", { token: outsider.token })).status, 403);
  assert.equal(
    (await post(alice.token, { audience: everyone, pinned: true })).json.error,
    "pin_admin_only",
  );
  assert.equal(
    (await post(alice.token, { audience: { all: false, roleIds: [], userIds: [] } })).json.error,
    "audience_empty",
  );
  assert.equal(
    (await post(admin.token, { body: "[x](javascript:alert(1))", audience: everyone })).json.error,
    "invalid_link",
  );
  assert.equal(
    (
      await post(alice.token, {
        audience: {
          all: false,
          roleIds: [],
          userIds: [admin.id, admin.id.replace(/.$/, (end) => (end === "0" ? "1" : "0"))],
        },
      })
    ).json.error,
    "unknown_person",
  );
  assert.equal(
    (await post(alice.token, { audience: everyone, body: "長".repeat(20_001) })).status,
    400,
    "a body over 20,000 characters",
  );
  assert.equal(
    (await post(alice.token, { audience: everyone })).json.error,
    "audience_all_admin_only",
  );
  const options = await call("/announcements/options", { token: alice.token });
  assert.deepEqual(options.json.poster, {
    canPost: true,
    emailConfigured: true,
    canPin: false,
    canAddressAll: false,
    hourlyLimit: null,
    dailyLimit: 5,
  });
  assert.equal(
    (options.json.roles as { key: string; name: string }[]).find((role) => role.key === "member")
      ?.name,
    "成員",
  );

  // ── Mail is opt-in at creation only and unavailable without a configured transport ──
  const noEmail = await post(alice.token, { audience: everyone, email: "FORCED" });
  assert.equal(noEmail.status, 400, "reject arbitrary mail instructions");
  const off = createApp({ db, config, mailer: null });
  const headers = {
    cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${admin.token}`,
    origin: config.PUBLIC_ORIGIN,
    "content-type": "application/json",
  };
  const disabled = await off.request("/api/v1/announcements/options", { headers });
  assert.equal(
    ((await disabled.json()) as { poster: { emailConfigured: boolean } }).poster.emailConfigured,
    false,
  );
  const refused = await off.request("/api/v1/announcements", {
    headers,
    method: "POST",
    body: JSON.stringify({ title: "title", body: "content", audience: everyone, forceEmail: true }),
  });
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "email_not_configured" });
  assert.equal((await post(alice.token, { audience: everyone, forceEmail: true })).status, 403);
  assert.equal(await db.announcementEmail.count(), 0);

  // ── Reach preview ──
  const reach = await call("/announcements/reach", {
    token: alice.token,
    method: "POST",
    body: { audience: everyone },
  });
  assert.equal(reach.status, 200);
  // Everyone but Alice herself: admin, bob, carol, outsider; Bob turned push off.
  assert.deepEqual(reach.json, { recipients: 4, pushOff: 1, emailRecipients: 4 });

  // ── A member's post to a role and one person: inbox for both, push as each one chose ──
  const teamPost = await post(carol.token, {
    title: "影像組週會改時間",
    audience: { all: false, roleIds: [team.id], userIds: [alice.id] },
  });
  assert.equal(teamPost.status, 201);
  assert.equal(teamPost.json.recipients, 2);
  const teamId = teamPost.json.id as string;
  const teamNotes = await db.notification.findMany({
    where: { subjectId: teamId },
    include: { deliveries: true },
  });
  assert.deepEqual(teamNotes.map((row) => row.recipientId).sort(), [alice.id, bob.id].sort());
  const channelsOf = (id: string) =>
    teamNotes.find((row) => row.recipientId === id)!.deliveries.map((row) => row.channel);
  assert.deepEqual(channelsOf(alice.id), ["PUSH"], "push by default");
  assert.deepEqual(channelsOf(bob.id), [], "push turned off; the inbox still has it");

  // Visibility follows the audience: Bob (role), Alice (named), Carol (author), admins.
  for (const [who, sees] of [
    [alice, true],
    [bob, true],
    [carol, true],
    [admin, true],
    [outsider, false],
  ] as const) {
    const detail = await call(`/announcements/${teamId}`, { token: who.token });
    assert.equal(detail.status, sees ? 200 : 404, who.username);
    const list = await call("/announcements", { token: who.token });
    assert.equal(
      (list.json.items as { id: string }[]).some((item) => item.id === teamId),
      sees,
      who.username,
    );
  }

  // ── An administrator's pinned maintenance post to everyone, without push ──
  const maintenance = await post(admin.token, {
    title: "NAS 維護",
    category: "MAINTENANCE",
    pinned: true,
    maintenance: {
      start: new Date(Date.now() + 24 * hour).toISOString(),
      end: new Date(Date.now() + 26 * hour).toISOString(),
    },
    audience: everyone,
    push: false,
  });
  assert.equal(maintenance.status, 201);
  assert.equal(maintenance.json.recipients, 4);
  const maintenanceId = maintenance.json.id as string;
  const inbox = await db.notification.findMany({
    where: { subjectId: maintenanceId },
    include: { deliveries: true },
  });
  assert.deepEqual(
    inbox.map((row) => row.recipientId).sort(),
    [alice.id, bob.id, carol.id, outsider.id].sort(),
    "every recipient's inbox",
  );
  assert.ok(
    inbox.every((row) => row.deliveries.length === 0),
    "push was not chosen",
  );
  const push = recorder();
  await deliverNotifications(db, { channels: { PUSH: push.adapter }, topics: catalog });
  assert.deepEqual(
    push.sent.map((item) => item.to),
    [alice.id],
  );
  assert.equal(push.sent[0]!.message.title, "公告：影像組週會改時間");
  assert.equal(push.sent[0]!.message.body, "ann-carol：內容 連結");
  assert.equal(push.sent[0]!.message.path, `/announcements/a/${teamId}`);
  const aliceMaintenance = await call("/notifications", { token: alice.token });
  const maintenanceNote = (
    aliceMaintenance.json.items as { url: string; title: string; body: string }[]
  ).find((item) => item.url.endsWith(maintenanceId));
  assert.equal(maintenanceNote?.title, "維護：NAS 維護");
  assert.match(maintenanceNote?.body ?? "", /^維護時間：/);

  // ── Pinned first, unread counts, mark read ──
  const bobList = await call("/announcements", { token: bob.token });
  assert.deepEqual(
    (bobList.json.items as { id: string }[]).map((item) => item.id),
    [maintenanceId, teamId],
  );
  assert.equal(bobList.json.unread, 2);
  assert.equal(
    (await call(`/announcements/${teamId}/read`, { token: bob.token, method: "POST" })).status,
    200,
  );
  assert.equal((await call("/announcements/unread-count", { token: bob.token })).json.unread, 1);
  const bobInbox = await db.notification.findFirst({
    where: { recipientId: bob.id, subjectId: teamId },
  });
  assert.ok(bobInbox?.readAt, "opening the announcement reads its inbox item");
  assert.equal(
    (await call(`/announcements/${teamId}/read`, { token: outsider.token, method: "POST" })).status,
    404,
  );
  assert.equal(
    (await call("/announcements/read-all", { token: bob.token, method: "POST" })).json.marked,
    1,
  );
  assert.equal((await call("/announcements/unread-count", { token: bob.token })).json.unread, 0);
  // The author's own posts never count as unread.
  assert.equal((await call("/announcements/unread-count", { token: admin.token })).json.unread, 1);

  // ── Editing: the author only; administrators delete but do not edit others' ──
  for (const [who, status] of [
    [admin, 403],
    [bob, 403],
    [outsider, 404],
  ] as const)
    assert.equal(
      (
        await call(`/announcements/${teamId}`, {
          token: who.token,
          method: "PATCH",
          body: { title: "x" },
        })
      ).status,
      status,
      who.username,
    );
  const edited = await call(`/announcements/${teamId}`, {
    token: carol.token,
    method: "PATCH",
    body: { title: "影像組週會改到週四", expiresAt: new Date(Date.now() + hour).toISOString() },
  });
  assert.equal(edited.status, 200);
  const detail = await call(`/announcements/${teamId}`, { token: carol.token });
  assert.equal(detail.json.title, "影像組週會改到週四");
  assert.ok(detail.json.editedAt);
  assert.deepEqual(detail.json.can, { edit: true, delete: true });
  assert.deepEqual(detail.json.audience.roles, [{ id: team.id, name: "影像組" }]);
  assert.deepEqual(detail.json.delivery, { push: true, recipients: 2, forceEmail: false });

  // Expired: gone from the list, still under 已下架 and by link.
  await db.announcement.update({
    where: { id: teamId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.ok(
    !((await call("/announcements", { token: alice.token })).json.items as { id: string }[]).some(
      (item) => item.id === teamId,
    ),
  );
  assert.ok(
    (
      (await call("/announcements?status=expired", { token: alice.token })).json.items as {
        id: string;
      }[]
    ).some((item) => item.id === teamId),
  );
  assert.equal((await call(`/announcements/${teamId}`, { token: alice.token })).json.expired, true);

  // ── Deletion: never refused for the author or an admin; shows what goes with it ──
  assert.equal((await call(`/announcements/${teamId}/deletion`, { token: bob.token })).status, 403);
  const impact = await call(`/announcements/${teamId}/deletion`, { token: admin.token });
  assert.equal(impact.status, 200);
  assert.equal(impact.json.notifications, 2);
  assert.equal(
    (await call(`/announcements/${teamId}`, { token: bob.token, method: "DELETE" })).status,
    403,
  );
  assert.equal(
    (await call(`/announcements/${teamId}`, { token: admin.token, method: "DELETE" })).status,
    200,
  );
  assert.equal(await db.notification.count({ where: { subjectId: teamId } }), 0);
  assert.equal((await call(`/announcements/${teamId}`, { token: carol.token })).status, 404);

  // ── Audit ──
  const actions = await db.auditEvent.findMany({
    where: { targetType: "announcement" },
    orderBy: { createdAt: "asc" },
    select: { action: true },
  });
  assert.deepEqual(
    actions.map((row) => row.action),
    ["announcement.create", "announcement.create", "announcement.update", "announcement.delete"],
  );

  // ── Rate limits: deleting does not give posts back; a refused post counts nothing ──
  // Carol has posted 1 (deleted above); the member day bucket (5) trips first.
  const toAlice = { audience: { all: false, roleIds: [], userIds: [alice.id] } };
  for (let index = 1; index < postLimits.member.day.limit; index++)
    assert.equal((await post(carol.token, toAlice)).status, 201);
  const daily = await post(carol.token, toAlice);
  assert.equal(daily.status, 429);
  assert.equal(daily.json.scope, "day");
  assert.equal(daily.json.limit, 5);
  const retryAfter = Number(daily.headers.get("retry-after"));
  assert.ok(retryAfter > 0);
  assert.ok(Math.abs(Date.now() + retryAfter * 1000 - Date.parse(daily.json.retryAt)) < 5_000);
  assert.ok(Date.parse(daily.json.retryAt) > Date.now() + 20 * hour);
  // Racing requests never get past the limit together.
  const room = postLimits.member.day.limit - (await hitsSoFar(db, postLimits.member.day, alice.id));
  const racing = await Promise.all(
    Array.from({ length: room + 2 }, () =>
      post(alice.token, { audience: { all: false, roleIds: [], userIds: [bob.id] } }),
    ),
  );
  assert.equal(racing.filter((result) => result.status === 201).length, room);
  assert.equal(racing.filter((result) => result.status === 429).length, 2);
  // Members share 60 a day.
  await db.rateLimitBucket.update({
    where: { key: `${postLimits.member.site.name}:all` },
    data: { count: postLimits.member.site.limit },
  });
  const before = await hitsSoFar(db, postLimits.member.day, bob.id);
  const site = await post(bob.token, toAlice);
  assert.equal(site.status, 429);
  assert.equal(site.json.scope, "site");
  assert.equal(site.json.limit, 60);
  assert.equal(await hitsSoFar(db, postLimits.member.day, bob.id), before);
  assert.equal((await post(admin.token, { audience: everyone })).status, 201);
  for (const [scope, bucket] of [
    ["hour", postLimits.admin.hour],
    ["day", postLimits.admin.day],
  ] as const) {
    const key = bucket.name + ":" + admin.id;
    await db.rateLimitBucket.update({ where: { key }, data: { count: bucket.limit } });
    const result = await post(admin.token, toAlice);
    assert.equal(result.status, 429);
    assert.equal(result.json.scope, scope);
    assert.equal(result.json.limit, bucket.limit);
    await db.rateLimitBucket.update({ where: { key }, data: { count: 1 } });
  }

  // Unauthenticated: nothing.
  assert.equal((await call("/announcements")).status, 401);
  assert.equal(mailed.length, 0, "no mail was sent");

  assert.equal(await db.announcementEmail.count(), 0);
  await db.rateLimitBucket.deleteMany();
  const pending = await db.user.create({
    data: { username: "pending", email: "pending@keyway.test", displayName: "pending" },
  });
  await db.user.createMany({
    data: [
      {
        username: "machine",
        kind: "AUTOMATION",
        status: "ACTIVE",
        email: "machine@automation.invalid",
        displayName: "machine",
      },
      {
        username: "disabled",
        status: "DISABLED",
        email: "disabled@keyway.test",
        displayName: "disabled",
      },
    ],
  });
  await db.user.update({ where: { id: bob.id }, data: { emailVerifiedAt: new Date() } });
  const reachAll = await call("/announcements/reach", {
    token: admin.token,
    method: "POST",
    body: { audience: everyone },
  });
  assert.equal(reachAll.json.emailRecipients, 5);
  const message = await post(admin.token, {
    audience: everyone,
    push: false,
    forceEmail: true,
    title: "新入口啟用說明",
    body: `### 第一次登入\n\n${"使用登記信箱。".repeat(90)}\n\n[完整步驟](/guides/start)\n\n全文結尾`,
  });
  assert.equal(message.status, 201);
  const mailId = message.json.id as string;
  const mailPath = `/announcements/${mailId}`;
  const queued = await call(mailPath, { token: admin.token });
  assert.equal(queued.json.delivery.email.pending, 5);
  assert.equal(queued.json.delivery.forceEmail, true);
  assert.equal((await call(mailPath, { token: bob.token })).json.delivery.email, undefined);
  assert.equal(
    (await call(mailPath, { token: admin.token, method: "PATCH", body: { forceEmail: false } }))
      .status,
    400,
  );
  assert.equal(mailed.length, 0);
  const deliver = (adapter = mailer) =>
    deliverAnnouncementEmails(db, adapter, config.PUBLIC_ORIGIN);
  await Promise.all([deliver(), deliver()]);
  assert.deepEqual(
    mailed.map((x) => x.to).sort(),
    [alice, bob, carol, outsider, pending].map((x) => x.email).sort(),
  );
  for (const letter of mailed) {
    assert.match(letter.subject, /新入口啟用說明/);
    assert.match(letter.text, /全文結尾/);
    const guide = new URL("/guides/start", config.PUBLIC_ORIGIN).href;
    assert.ok(letter.text.includes(guide));
    assert.ok(letter.html?.includes(`href="${guide}"`));
    assert.ok(letter.html?.includes("全文結尾"));
    assert.ok(letter.text.includes(`/announcements/a/${mailId}`));
  }
  assert.equal(new Set(mailed.map((x) => x.idempotencyKey)).size, 5);
  assert.equal((await call(mailPath, { token: admin.token })).json.delivery.email.sent, 5);
  await call(mailPath, { token: admin.token, method: "PATCH", body: { title: "edit" } });
  await deliver();
  assert.equal(mailed.length, 5);
  const targeted = {
    all: false,
    userIds: [bob.id, bob.id, carol.id, admin.id],
    roleIds: [team.id],
  };
  const teamMail = await post(alice.token, { audience: targeted, forceEmail: true, push: false });
  assert.equal(teamMail.status, 201);
  const sentBefore = mailed.length;
  let attempts = 0;
  await deliver({
    async send({ to }) {
      attempts++;
      throw new MailFailure(
        to === bob.email ? "unknown" : to === admin.email ? "limited" : "rejected",
        "hidden",
      );
    },
  });
  assert.equal(attempts, 3);
  const status = await call(`/announcements/${teamMail.json.id}`, { token: alice.token });
  assert.deepEqual(status.json.delivery.email, {
    sent: 0,
    skipped: 0,
    failed: 1,
    unknown: 1,
    pending: 1,
  });
  await deliverAnnouncementEmails(
    db,
    mailer,
    config.PUBLIC_ORIGIN,
    () => new Date(Date.now() + hour),
  );
  assert.equal(mailed.length, sentBefore + 1);
  assert.equal(mailed.at(-1)?.to, admin.email);
  const held = await post(admin.token, {
    audience: { all: false, userIds: [alice.id, carol.id], roleIds: [team.id] },
    forceEmail: true,
  });
  assert.equal(held.status, 201);
  await db.user.update({ where: { id: alice.id }, data: { status: "DISABLED" } });
  await db.user.update({ where: { id: carol.id }, data: { email: "changed@keyway.test" } });
  await db.userRole.deleteMany({ where: { userId: bob.id, roleId: team.id } });
  await deliver();
  assert.equal(
    (await call(`/announcements/${held.json.id}`, { token: admin.token })).json.delivery.email
      .skipped,
    3,
  );
  assert.equal(mailed.length, sentBefore + 1);
  const retract = await post(admin.token, { audience: everyone, forceEmail: true, push: false });
  assert.equal(
    (await call(`/announcements/${retract.json.id}`, { token: admin.token, method: "DELETE" }))
      .status,
    200,
  );
  await deliver();
  assert.equal(mailed.length, sentBefore + 1);
  console.log("announcements passed");
} finally {
  await db.$disconnect();
}
