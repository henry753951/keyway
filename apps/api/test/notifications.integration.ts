import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createApp } from "../src/app.ts";
import { performAction } from "../src/features/notifications/act.ts";
import { issueActionToken, spendActionToken } from "../src/features/notifications/action-tokens.ts";
import {
  catalog,
  mfaChanged,
  nasEnabled,
  userCreated,
} from "../src/features/notifications/catalog.ts";
import type {
  ChannelAdapter,
  Channels,
  DeliveryOutcome,
} from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import { notify } from "../src/features/notifications/notify.ts";
import { defineTopic, type Topic } from "../src/features/notifications/topics.ts";
import { noticeExpiringTokens } from "../src/features/access-tokens/expiry-notices.ts";
import { finalizePasskeyRegistration } from "../src/features/auth/passkey-flow.ts";
import { createSession } from "../src/features/auth/sign-in.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Its own database, so delivery passes only ever see this test's rows.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Notifications database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config });
const hour = 3_600_000;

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
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + hour),
    },
  });
  return { ...user, token, sessionId: session.id };
}

const call = (
  path: string,
  {
    token,
    method = "GET",
    body,
    origin = config.PUBLIC_ORIGIN,
  }: {
    token?: string;
    method?: string;
    body?: unknown;
    origin?: string | null;
  } = {},
) =>
  api.request(`/api/v1${path}`, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** A channel that answers with scripted outcomes and records what it was asked to send. */
function scripted(outcomes: DeliveryOutcome[], respectsQuietHours: boolean) {
  const sent: string[] = [];
  const adapter: ChannelAdapter = {
    respectsQuietHours,
    async send(recipient, message) {
      sent.push(`${recipient.id}:${message.title}`);
      return outcomes.shift() ?? { status: "sent" };
    },
  };
  return { adapter, sent };
}

try {
  const admin = await person("notify-admin", ["admin", "member"]);
  const other = await person("notify-admin-2", ["admin", "member"]);
  const member = await person("notify-member");

  // ── notify(): dedupe and preference resolution ──
  await db.notificationPreference.createMany({
    data: [
      { userId: member.id, category: "security", channel: "PUSH", enabled: false },
      { userId: member.id, category: "account", channel: "INBOX", enabled: false },
    ],
  });
  const mfa = {
    recipients: [member.id],
    subject: { type: "user", id: member.id },
    data: { change: "enabled" as const },
    dedupeKey: `test:mfa:${randomUUID()}`,
  };
  assert.equal(await db.$transaction((tx) => notify(tx, mfaChanged, mfa)), 1);
  assert.equal(await db.$transaction((tx) => notify(tx, mfaChanged, mfa)), 0, "deduped");
  const security = await db.notification.findFirstOrThrow({
    where: { recipientId: member.id, topic: mfaChanged.key },
    include: { deliveries: true },
  });
  assert.deepEqual(security.deliveries, [], "push switched off: inbox only");
  await notify(db, nasEnabled, {
    recipients: [member.id],
    subject: { type: "nas_account", id: member.id },
    data: { username: "notify-member" },
    dedupeKey: `test:nas:${randomUUID()}`,
  });
  const nas = await db.notification.findFirstOrThrow({
    where: { recipientId: member.id, topic: nasEnabled.key },
    include: { deliveries: true },
  });
  assert.ok(nas.archivedAt, "inbox switched off: not in the inbox, still pushed");
  assert.deepEqual(
    nas.deliveries.map((row) => row.channel),
    ["PUSH"],
  );
  // A rolled back business change sends nothing.
  await assert.rejects(
    db.$transaction(async (tx) => {
      await notify(tx, mfaChanged, { ...mfa, dedupeKey: "test:rolled-back" });
      throw new Error("business change failed");
    }),
  );
  assert.equal(
    await db.notification.count({ where: { dedupeKey: { startsWith: "test:rolled-back" } } }),
    0,
  );
  // The actor is not notified of their own action.
  await notify(db, userCreated, {
    recipients: [admin.id, other.id],
    subject: { type: "user", id: member.id },
    actorId: admin.id,
    data: { username: "notify-member", displayName: "notify-member" },
    dedupeKey: `test:created:${randomUUID()}`,
  });
  assert.equal(await db.notification.count({ where: { topic: userCreated.key } }), 1);
  assert.equal(
    (await db.notification.findFirstOrThrow({ where: { topic: userCreated.key } })).recipientId,
    other.id,
  );

  // ── delivery: quiet hours, backoff, give-up, lease ──
  await db.notificationDelivery.updateMany({ data: { state: "SKIPPED" } });
  const now = new Date("2026-11-28T15:30:00Z"); // 23:30 in Taipei
  await db.notificationSettings.create({
    data: { userId: member.id, quietStart: 22 * 60, quietEnd: 7 * 60, timeZone: "Asia/Taipei" },
  });
  const fresh = await db.notification.create({
    data: {
      recipientId: member.id,
      topic: nasEnabled.key,
      category: "account",
      subjectType: "nas_account",
      subjectId: member.id,
      data: { username: "notify-member" },
      url: "/account/nas",
      dedupeKey: `test:delivery:${randomUUID()}`,
      createdAt: new Date(now.getTime() - 60_000),
      deliveries: { create: [{ channel: "PUSH", nextAt: now }] },
    },
    include: { deliveries: true },
  });
  const push = scripted(
    [
      { status: "retry", code: "push_retry" },
      { status: "retry", code: "push_retry" },
    ],
    true,
  );
  const channels: Channels = { PUSH: push.adapter };
  const options = { channels };
  // Two concurrent passes: the lease and SKIP LOCKED hand each row to one of them.
  await Promise.all([
    deliverNotifications(db, options, now),
    deliverNotifications(db, options, now),
  ]);
  assert.equal(push.sent.length, 0, "push waits for quiet hours to end");
  const pushRow = () =>
    db.notificationDelivery.findFirstOrThrow({ where: { notificationId: fresh.id } });
  let row = await pushRow();
  assert.equal(row.state, "PENDING");
  assert.equal(row.attempts, 0);
  assert.equal(row.nextAt.toISOString(), "2026-11-28T23:00:00.000Z");
  const morning = new Date("2026-11-28T23:00:00Z");
  await deliverNotifications(db, options, morning);
  row = await pushRow();
  assert.equal(row.attempts, 1);
  assert.equal(row.errorCode, "push_retry");
  assert.equal(row.nextAt.getTime() - morning.getTime(), 60_000, "first retry after 1 minute");
  const second = new Date(morning.getTime() + 60_000);
  await deliverNotifications(db, options, second);
  row = await pushRow();
  assert.equal(row.attempts, 2);
  assert.equal(row.nextAt.getTime() - second.getTime(), 5 * 60_000, "then 5 minutes");
  await deliverNotifications(db, options, new Date(second.getTime() + 5 * 60_000));
  row = await pushRow();
  assert.equal(row.state, "SENT");
  assert.equal(push.sent.length, 3);
  assert.equal(push.sent[2], `${member.id}:NAS 帳號已開通`);

  // Given up a day after creation; administrators are told once a day per channel.
  const old = await db.notification.create({
    data: {
      recipientId: member.id,
      topic: nasEnabled.key,
      category: "account",
      subjectType: "nas_account",
      subjectId: member.id,
      data: { username: "notify-member" },
      url: "/account/nas",
      dedupeKey: `test:old:${randomUUID()}`,
      createdAt: new Date(morning.getTime() - 23.9 * hour),
      deliveries: { create: [{ channel: "PUSH", nextAt: morning, attempts: 3 }] },
    },
  });
  const failing = scripted([{ status: "retry", code: "push_retry" }], true);
  await deliverNotifications(db, { ...options, channels: { PUSH: failing.adapter } }, morning);
  const gaveUp = await db.notificationDelivery.findFirstOrThrow({
    where: { notificationId: old.id },
  });
  assert.equal(gaveUp.state, "FAILED");
  assert.equal(gaveUp.errorCode, "gave_up");
  assert.equal(
    await db.notification.count({
      where: { topic: "system.delivery_failing", category: "system" },
    }),
    2,
    "both administrators hear about it",
  );
  // Switched off after it was queued: skipped. Disabled account: skipped.
  await db.notificationDelivery.updateMany({
    where: { state: "PENDING" },
    data: { state: "SKIPPED" },
  });
  await notify(db, nasEnabled, {
    recipients: [admin.id],
    subject: { type: "nas_account", id: admin.id },
    data: { username: "notify-admin" },
    dedupeKey: `test:off:${randomUUID()}`,
  });
  await db.notificationPreference.create({
    data: { userId: admin.id, category: "account", channel: "PUSH", enabled: false },
  });
  const quietPush = scripted([], true);
  await deliverNotifications(db, { ...options, channels: { PUSH: quietPush.adapter } });
  assert.equal(quietPush.sent.length, 0);
  assert.equal(
    (
      await db.notificationDelivery.findFirstOrThrow({
        where: { channel: "PUSH", notification: { recipientId: admin.id, topic: nasEnabled.key } },
      })
    ).errorCode,
    "turned_off",
  );

  // ── one-time action tokens ──
  let ran = 0;
  let allowed = true;
  const actionTopic = defineTopic({
    key: "test.action",
    category: "membership",
    data: z.object({}),
    url: () => "/apps",
    render: () => ({ title: "測試", body: "測試動作" }),
    actions: {
      approve: {
        title: "核准",
        done: "已核准",
        authorize: async ({ recipientId }) => allowed && recipientId === member.id,
        run: async () => {
          ran++;
        },
      },
    },
  });
  const topics = new Map<string, Topic<unknown>>([...catalog, [actionTopic.key, actionTopic]]);
  const target = await db.notification.create({
    data: {
      recipientId: member.id,
      topic: actionTopic.key,
      category: "membership",
      subjectType: "test",
      subjectId: "1",
      url: "/apps",
      dedupeKey: `test:action:${randomUUID()}`,
    },
  });
  const token = await issueActionToken(db, target.id, ["approve"]);
  assert.equal((await db.notificationActionToken.findFirstOrThrow()).tokenHash.length, 64);
  assert.equal(
    await db.notificationActionToken.count({ where: { tokenHash: token } }),
    0,
    "only the hash is stored",
  );
  assert.deepEqual(await performAction(db, { token, action: "decline" }, topics), {
    ok: false,
    error: "gone",
  });
  const results = await Promise.all([
    performAction(db, { token, action: "approve" }, topics),
    performAction(db, { token, action: "approve" }, topics),
  ]);
  assert.equal(results.filter((result) => result.ok).length, 1, "single use, even concurrently");
  assert.equal(ran, 1);
  assert.ok((await db.notification.findUniqueOrThrow({ where: { id: target.id } })).readAt);
  // Authorization is checked again at use: a recipient who may no longer act is refused.
  allowed = false;
  const denied = await issueActionToken(db, target.id, ["approve"]);
  assert.deepEqual(await performAction(db, { token: denied, action: "approve" }, topics), {
    ok: false,
    error: "forbidden",
    url: "/apps",
  });
  allowed = true;
  const disabledToken = await issueActionToken(db, target.id, ["approve"]);
  await db.user.update({ where: { id: member.id }, data: { status: "DISABLED" } });
  assert.equal(
    (await performAction(db, { token: disabledToken, action: "approve" }, topics)).ok,
    false,
  );
  await db.user.update({ where: { id: member.id }, data: { status: "ACTIVE" } });
  const expiring = await issueActionToken(
    db,
    target.id,
    ["approve"],
    new Date(Date.now() - 4 * 24 * hour),
  );
  assert.equal(await spendActionToken(db, expiring, "approve"), null, "expired");
  assert.equal(ran, 1);

  // The HTTP endpoint ignores cookies and Origin; the token is the only credential.
  const http = await issueActionToken(db, target.id, ["approve"]);
  const act = (body: unknown, origin: string | null = null) =>
    call("/notifications/act", { method: "POST", body, origin, token: admin.token });
  // The real catalog has no topic with actions yet, so a valid token is still "gone".
  assert.equal((await act({ token: http, action: "approve" })).status, 410);
  assert.equal(
    (await act({ token: "x".repeat(43), action: "approve" }, "https://evil.test")).status,
    410,
  );
  assert.equal((await act({ token: http, action: "Bad Action" })).status, 400);
  let limited = 0;
  for (let index = 0; index < 35; index++)
    if ((await act({ token: "y".repeat(43), action: "approve" })).status === 429) limited++;
  assert.ok(limited > 0, "rate limited per client");

  // ── producer: passkey added (security; this member switched push off) ──
  const challenge = await db.passkeyChallenge.create({
    data: {
      userId: member.id,
      challenge: "c",
      purpose: "REGISTER",
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const passkey = await finalizePasskeyRegistration(db, {
    challengeId: challenge.id,
    sessionId: member.sessionId,
    userId: member.id,
    credential: {
      id: `cred-${randomUUID()}`,
      publicKey: new Uint8Array([1, 2, 3]),
      counter: 0,
      transports: ["internal"],
      deviceType: "multiDevice",
      backedUp: true,
      aaguid: null,
    },
  });
  assert.ok(passkey);
  const added = await db.notification.findFirstOrThrow({
    where: { topic: "security.passkey_added", recipientId: member.id },
    include: { deliveries: true },
  });
  assert.equal(added.subjectId, passkey.id);
  assert.deepEqual(added.deliveries, []);

  // ── producer: a sign-in from a device none of the recent sign-ins used ──
  const signIn = (userAgent: string) =>
    db.$transaction((tx) =>
      createSession(tx, {
        userId: member.id,
        method: "PASSKEY",
        meta: { userAgent, ipAddress: "192.0.2.10" },
      }),
    );
  const chromeMac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
  await db.session.updateMany({ where: { userId: member.id }, data: { userAgent: chromeMac } });
  await signIn(chromeMac);
  assert.equal(await db.notification.count({ where: { topic: "security.new_sign_in" } }), 0);
  await signIn(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  );
  const signInNotice = await db.notification.findFirstOrThrow({
    where: { topic: "security.new_sign_in", recipientId: member.id },
  });
  assert.equal((signInNotice.data as { device: string }).device, "Safari · iOS");

  // ── producer: access tokens expiring within a week, announced once ──
  await db.accessToken.create({
    data: {
      tokenHash: randomUUID(),
      prefix: "hsl_test",
      name: "CI",
      kind: "PERSONAL",
      ownerId: member.id,
      expiresAt: new Date(Date.now() + 3 * 24 * hour),
    },
  });
  await db.accessToken.create({
    data: {
      tokenHash: randomUUID(),
      prefix: "hsl_late",
      name: "Later",
      kind: "PERSONAL",
      ownerId: member.id,
      expiresAt: new Date(Date.now() + 30 * 24 * hour),
    },
  });
  assert.equal(await noticeExpiringTokens(db), 1);
  assert.equal(await noticeExpiringTokens(db), 0);

  // ── API: inbox, preferences and devices are the signed-in person's own ──
  assert.equal((await call("/notifications")).status, 401);
  assert.equal((await call("/notifications/unread-count")).status, 401);
  assert.equal((await call("/me/notification-preferences")).status, 401);
  const inbox = await (await call("/notifications", { token: member.token })).json();
  assert.ok(inbox.items.length > 0);
  assert.ok(inbox.items.every((item: { id: string }) => item.id));
  assert.ok(!inbox.items.some((item: { id: string }) => item.id === nas.id), "archived");
  assert.ok(
    !inbox.items.some((item: { topic: string }) => item.topic === actionTopic.key),
    "unknown topic",
  );
  const count = await (await call("/notifications/unread-count", { token: member.token })).json();
  assert.equal(count.unread, inbox.unread);
  // Members never see administrator topics, even if one reached their table.
  await notify(db, userCreated, {
    recipients: [member.id],
    subject: { type: "user", id: admin.id },
    data: { username: "x", displayName: "x" },
    dedupeKey: `test:leak:${randomUUID()}`,
  });
  const after = await (await call("/notifications", { token: member.token })).json();
  assert.ok(!after.items.some((item: { topic: string }) => item.topic === userCreated.key));
  // Reading someone else's notification changes nothing.
  const othersRow = await db.notification.findFirstOrThrow({ where: { recipientId: other.id } });
  // Delivery history follows current permissions even for old grants and crafted cursors.
  const log = (query = "") => call("/me/notification-log" + query, { token: member.token });
  assert.equal((await call("/me/notification-log")).status, 401);
  assert.equal((await call("/admin/notification-log")).status, 401);
  assert.equal((await call("/admin/notification-log", { token: member.token })).status, 403);
  assert.equal((await log("?channel=email")).status, 400);
  assert.equal((await log("?before=" + othersRow.id)).status, 400);
  const restricted = await db.notification.findFirstOrThrow({
    where: { recipientId: member.id, topic: userCreated.key },
  });
  assert.equal((await log("?before=" + restricted.id)).status, 400);
  assert.deepEqual((await (await log("?topic=" + userCreated.key)).json()).items, []);
  const mine = await (await log("?recipient=" + other.id)).json();
  assert.ok(mine.items.length);
  assert.ok(
    mine.items.every(
      (row: { recipient: { id: string }; topic: string }) =>
        row.recipient.id === member.id && row.topic !== userCreated.key,
    ),
  );
  assert.ok(mine.topics.every((row: { key: string }) => row.key !== userCreated.key));
  const pushes = await (await log("?channel=push")).json();
  const pushOnly = pushes.items.find((row: { id: string }) => row.id === nas.id);
  assert.deepEqual(
    pushOnly.channels.map((row: { channel: string }) => row.channel),
    ["inbox", "push"],
  );
  assert.equal(pushOnly.channels[0].reason, "turned_off");
  assert.equal((await log("?channel=inbox&before=" + nas.id)).status, 400);
  assert.equal((await log("?channel=push&before=" + security.id)).status, 400);
  const audit = await call(
    "/admin/notification-log?recipient=" + member.id + "&topic=" + userCreated.key,
    { token: admin.token },
  );
  assert.equal(audit.status, 200);
  assert.deepEqual(
    (await audit.json()).items.map((row: { id: string }) => row.id),
    [restricted.id],
  );
  assert.equal(
    (
      await call("/notifications/read", {
        method: "POST",
        token: member.token,
        body: { ids: [othersRow.id] },
      })
    ).status,
    200,
  );
  assert.equal(
    (await db.notification.findUniqueOrThrow({ where: { id: othersRow.id } })).readAt,
    null,
  );
  assert.equal(
    (await call("/notifications/read-all", { method: "POST", token: member.token, body: {} }))
      .status,
    200,
  );
  assert.equal(
    (await (await call("/notifications/unread-count", { token: member.token })).json()).unread,
    0,
  );
  assert.equal(
    (
      await call("/notifications/read-all", {
        method: "POST",
        token: member.token,
        body: {},
        origin: "https://evil.test",
      })
    ).status,
    403,
    "cookie routes still require Keyway origin",
  );

  // ── API: deleting is limited to the caller's own notifications ──
  const deletable = await db.notification.findMany({
    where: { recipientId: member.id, archivedAt: null, inbox: true },
    include: { deliveries: true },
  });
  const withDelivery = deletable.find((row) => row.deliveries.length > 0) ?? deletable[0]!;
  assert.equal(
    (
      await call("/notifications/archive", {
        method: "POST",
        body: { ids: [withDelivery.id] },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call("/notifications/archive", {
        method: "POST",
        token: member.token,
        body: { ids: ["not-a-uuid"] },
      })
    ).status,
    400,
    "IDs are validated",
  );
  const othersDelete = await call("/notifications/archive", {
    method: "POST",
    token: member.token,
    body: { ids: [othersRow.id] },
  });
  assert.equal(othersDelete.status, 200);
  assert.equal((await othersDelete.json()).archived, 0);
  assert.ok(await db.notification.findUnique({ where: { id: othersRow.id } }), "not theirs");
  const ownDelete = await call("/notifications/archive", {
    method: "POST",
    token: member.token,
    body: { ids: [withDelivery.id, othersRow.id] },
  });
  assert.equal((await ownDelete.json()).archived, 1);
  assert.ok(
    (await db.notification.findUniqueOrThrow({ where: { id: withDelivery.id } })).archivedAt,
  );
  assert.equal(
    await db.notificationDelivery.count({ where: { notificationId: withDelivery.id } }),
    withDelivery.deliveries.length,
  );
  assert.equal(
    await db.notificationDelivery.count({
      where: { notificationId: withDelivery.id, state: "PENDING" },
    }),
    0,
  );
  const archived = await (
    await call("/notifications?archived=true", { token: member.token })
  ).json();
  assert.ok(archived.items.some((row: { id: string }) => row.id === withDelivery.id));
  const restore = (token: string, ids: string[]) =>
    call("/notifications/restore", { method: "POST", token, body: { ids } });
  assert.equal((await (await restore(other.token, [withDelivery.id])).json()).restored, 0);
  assert.equal((await (await restore(member.token, [withDelivery.id, nas.id])).json()).restored, 1);
  assert.ok((await db.notification.findUniqueOrThrow({ where: { id: nas.id } })).archivedAt);
  // 封存已讀: only read rows the caller sees; unread ones and other people's stay.
  const unreadKept = await db.notification.create({
    data: {
      recipientId: member.id,
      topic: nasEnabled.key,
      category: "account",
      subjectType: "user",
      subjectId: member.id,
      data: { username: "kept" },
      url: "/account/nas",
      dedupeKey: `test:unread-kept:${randomUUID()}`,
    },
  });
  const readBefore = await (
    await call("/notifications/read-count", { token: member.token })
  ).json();
  assert.ok(readBefore.read > 0);
  const othersBefore = await db.notification.count({ where: { recipientId: other.id } });
  const cleared = await call("/notifications/archive-read", {
    method: "POST",
    token: member.token,
    body: {},
  });
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).archived, readBefore.read, "the count shown is what goes");
  assert.equal(
    (await (await call("/notifications/read-count", { token: member.token })).json()).read,
    0,
  );
  assert.ok(await db.notification.findUnique({ where: { id: unreadKept.id } }), "unread stays");
  assert.equal(await db.notification.count({ where: { recipientId: other.id } }), othersBefore);
  assert.equal(
    (
      await call("/notifications/archive-read", {
        method: "POST",
        token: member.token,
        body: {},
        origin: "https://evil.test",
      })
    ).status,
    403,
  );

  const prefs = await (await call("/me/notification-preferences", { token: member.token })).json();
  assert.deepEqual(
    prefs.categories.map((row: { category: string }) => row.category),
    ["account", "security", "membership", "announcements"],
  );
  const securityRow = prefs.categories.find(
    (row: { category: string }) => row.category === "security",
  );
  assert.deepEqual(securityRow.required, []);
  assert.deepEqual(securityRow.channels, { inbox: true, push: false }, "push switched off");
  assert.equal("email" in prefs, false, "there is no email channel");
  assert.equal(prefs.quietHours.start, 22 * 60);
  const put = (body: unknown, token = member.token) =>
    call("/me/notification-preferences", { method: "PUT", token, body });
  assert.equal(
    (await put({ preferences: [{ category: "security", channel: "push", enabled: true }] })).status,
    200,
    "security push can be switched back on",
  );
  assert.equal(
    (await put({ preferences: [{ category: "system", channel: "push", enabled: true }] })).status,
    400,
  );
  assert.equal(
    (await put({ preferences: [{ category: "security", channel: "email", enabled: true }] }))
      .status,
    400,
    "email is not a channel",
  );
  assert.equal(
    (await put({ quietHours: { start: 60, end: 60, timeZone: "Asia/Taipei" } })).status,
    400,
  );
  assert.equal(
    (await put({ quietHours: { start: 61, end: 120, timeZone: "Asia/Taipei" } })).status,
    400,
  );
  const saved = await put({
    preferences: [{ category: "membership", channel: "push", enabled: false }],
    quietHours: null,
  });
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.equal(savedBody.quietHours, null);
  assert.equal(
    savedBody.categories.find((row: { category: string }) => row.category === "membership").channels
      .push,
    false,
  );
  const adminPrefs = await (
    await call("/me/notification-preferences", { token: admin.token })
  ).json();
  assert.ok(adminPrefs.categories.some((row: { category: string }) => row.category === "system"));

  // Push devices: push is not configured in this environment, so subscribing is refused,
  // and another person's device cannot be renamed, tested or removed.
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) },
    label: "Test",
  };
  assert.equal(
    (
      await call("/me/push-subscriptions", {
        method: "POST",
        token: member.token,
        body: subscription,
      })
    ).status,
    config.WEB_PUSH_PUBLIC_KEY ? 200 : 503,
  );
  const device = await db.pushSubscription.create({
    data: {
      userId: other.id,
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      p256dh: "p",
      auth: "a",
      label: "Other",
    },
  });
  assert.equal(
    (
      await call(`/me/push-subscriptions/${device.id}`, {
        method: "PATCH",
        token: member.token,
        body: { label: "Mine" },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await call(`/me/push-subscriptions/${device.id}/test`, {
        method: "POST",
        token: member.token,
      })
    ).status,
    404,
  );
  assert.equal(
    (await call(`/me/push-subscriptions/${device.id}`, { method: "DELETE", token: member.token }))
      .status,
    200,
  );
  assert.ok(await db.pushSubscription.findUnique({ where: { id: device.id } }), "not removed");
  assert.equal(
    (
      await call(`/me/push-subscriptions/${device.id}`, {
        method: "PATCH",
        token: other.token,
        body: { label: "工作筆電" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await db.pushSubscription.findUniqueOrThrow({ where: { id: device.id } })).label,
    "工作筆電",
  );

  process.stdout.write(
    "Notification outbox, delivery, action tokens, producers and API checks passed.\n",
  );
} finally {
  await db.notification.deleteMany();
  await db.accessToken.deleteMany();
  await db.pushSubscription.deleteMany();
  await db.notificationPreference.deleteMany();
  await db.notificationSettings.deleteMany();
  await db.passkeyCredential.deleteMany();
  await db.passkeyChallenge.deleteMany();
  await db.session.deleteMany();
  await db.user.deleteMany();
  await db.$disconnect();
}
