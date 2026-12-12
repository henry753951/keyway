/*
 * Why an outbox for one channel: web push is the only channel Keyway sends today, but the
 * outbox (NotificationDelivery rows, leases, retries) stays on purpose: a second channel
 * would be a new row kind, not a redesign. See docs/NOTIFICATIONS.md.
 */
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  every,
  exclusiveOnTopic,
  type JobCoordination,
  type ScheduledJob,
} from "../../lib/schedule.ts";
import { issueActionToken } from "./action-tokens.ts";
import { adminOnlyTopic, catalog, deliveryFailing, renderStored, type Catalog } from "./catalog.ts";
import {
  createPushChannel,
  type Channels,
  type DeliveryOutcome,
  type OutgoingMessage,
} from "./channels.ts";
import { adminRecipients, notify } from "./notify.ts";
import { isStale, nextAttempt, quietUntil } from "./schedule.ts";
import { isCategory, topicChannelEnabled, type Channel } from "./topics.ts";
import { createPushSender, pushPublicKey } from "./web-push.ts";

/*
 * Delivery runs after the business transaction committed (the delivery row is the
 * commitment): claimed with a lease and SKIP LOCKED so several API replicas never send the
 * same row twice, retried with backoff (1, 5, 30, 120 minutes), held back by quiet hours
 * (push only) and given up a day after the notification was created.
 */

const LEASE_MS = 5 * 60_000;
/** The safety net while notifications arrive; retries are due minutes apart anyway. */
const POLL_MS = 60_000;
/** While the listener is down, new deliveries are found by polling this often. */
const UNLISTENED_POLL_MS = 15_000;
/** Notified by the `NotificationDelivery` insert trigger on the jobs channel. */
export const DELIVERY_TOPIC = "notification-delivery";
/** Deliveries sent at once in one pass (each may reach several devices). */
export const DELIVERY_CONCURRENCY = 8;

/** Claims due deliveries by moving their next attempt past the lease. */
async function claim(db: Db, now: Date, limit: number): Promise<string[]> {
  const until = new Date(now.getTime() + LEASE_MS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "NotificationDelivery" SET "nextAt" = ${until}
    WHERE "id" IN (
      SELECT "id" FROM "NotificationDelivery"
      WHERE "state" = 'PENDING' AND "nextAt" <= ${now}
      ORDER BY "nextAt", "id" LIMIT ${limit} FOR UPDATE SKIP LOCKED
    ) RETURNING "id"::text AS "id"`;
  return rows.map((row) => row.id);
}

async function load(db: Db, ids: string[]) {
  return db.notificationDelivery.findMany({
    where: { id: { in: ids } },
    orderBy: [{ channel: "asc" }, { id: "asc" }],
    include: {
      notification: {
        include: {
          recipient: {
            select: {
              id: true,
              status: true,
              roles: { select: { role: { select: { key: true } } } },
              notificationSettings: true,
              notificationPrefs: true,
              pushSubscriptions: {
                select: { id: true, endpoint: true, p256dh: true, auth: true, sessionId: true },
              },
            },
          },
        },
      },
    },
  });
}
type Delivery = Awaited<ReturnType<typeof load>>[number];

/**
 * The devices a push goes to: every subscription of the recipient except those of the sign-ins
 * that started it (`Notification.originSessionIds`, and a topic's own `skipSession`), whose page
 * already shows it. Decided here on the server, never by the service worker dropping a push.
 */
export function pushTargets<Device extends { sessionId: string | null }>(
  devices: readonly Device[],
  originSessions: readonly (string | null | undefined)[],
): Device[] {
  const skip = new Set(originSessions.filter(Boolean));
  return devices.filter((device) => device.sessionId === null || !skip.has(device.sessionId));
}

export type Settled =
  | { state: "SENT" }
  | { state: "SKIPPED" | "FAILED"; code: string }
  | { state: "RETRY"; code: string; at: Date }
  | { state: "WAIT"; at: Date };

export type DeliveryOptions = {
  channels: Channels;
  topics?: Catalog;
};

type PushButtons = Pick<OutgoingMessage, "actions" | "token">;

/** Decides what to do with one claimed delivery, sending it when it is due. */
async function attempt(
  db: Db,
  delivery: Delivery,
  now: Date,
  options: DeliveryOptions,
): Promise<Settled> {
  const row = delivery.notification;
  const recipient = row.recipient;
  if (isStale(row.createdAt, now))
    return delivery.attempts
      ? { state: "FAILED", code: "gave_up" }
      : { state: "SKIPPED", code: "stale" };
  if (recipient.status !== "ACTIVE") return { state: "SKIPPED", code: "inactive" };
  const settings = recipient.notificationSettings;
  const actor = row.actorId
    ? await db.user.findUnique({ where: { id: row.actorId }, select: { displayName: true } })
    : null;
  const rendered = renderStored(
    row,
    { actorName: actor?.displayName ?? null, timeZone: settings?.timeZone ?? "Asia/Taipei" },
    options.topics,
  );
  if (!rendered || !isCategory(row.category)) return { state: "SKIPPED", code: "unknown_topic" };
  const isAdmin = recipient.roles.some((row) => row.role.key === "admin");
  if (adminOnlyTopic(rendered.topic) && !isAdmin) return { state: "SKIPPED", code: "not_admin" };
  const channel: Channel = "push";
  // Switched off after it was queued: the current choice wins.
  const saved = Object.fromEntries(
    recipient.notificationPrefs
      .filter((preference) => preference.category === row.category)
      .map((preference) => [preference.channel.toLowerCase(), preference.enabled]),
  );
  if (!topicChannelEnabled(rendered.topic, channel, saved, rendered.override))
    return { state: "SKIPPED", code: "turned_off" };
  const adapter = options.channels[delivery.channel];
  // The devices of the sign-ins that started it are left out: their page already shows it.
  const devices = pushTargets(recipient.pushSubscriptions, [
    ...row.originSessionIds,
    rendered.skipSession,
  ]);
  // A prompt the person just started (fixed channels) is not held for quiet hours.
  if (
    adapter.respectsQuietHours &&
    !rendered.topic.fixedChannels &&
    settings?.quietStart != null &&
    settings.quietEnd != null
  ) {
    const until = quietUntil(now, {
      start: settings.quietStart,
      end: settings.quietEnd,
      timeZone: settings.timeZone,
    });
    if (until) return { state: "WAIT", at: until };
  }
  let buttons: PushButtons = {};
  const actions = rendered.topic.actions;
  if (delivery.channel === "PUSH" && actions && devices.length) {
    const context = {
      recipientId: recipient.id,
      subject: { type: row.subjectType, id: row.subjectId },
    };
    const allowed: string[] = [];
    for (const [key, action] of Object.entries(actions))
      if (await action.authorize(context)) allowed.push(key);
    if (allowed.length)
      buttons = {
        actions: allowed.map((key) => ({ action: key, title: actions[key]!.title })),
        token: await issueActionToken(db, row.id, allowed, now),
      };
  }
  const remote = rendered.topic.remoteActions;
  if (delivery.channel === "PUSH" && remote && devices.length) {
    const extra = Object.entries(remote).map(([key, action]) => ({
      action: key,
      title: action.title,
      kind: action.kind,
    }));
    if (extra.length) buttons = { ...buttons, actions: [...(buttons.actions ?? []), ...extra] };
  }
  const outcome: DeliveryOutcome = await adapter.send(
    { id: recipient.id, devices },
    {
      title: rendered.title,
      body: rendered.body,
      path: row.url,
      tag: rendered.tag,
      ...buttons,
    },
  );
  if (outcome.status === "sent") return { state: "SENT" };
  if (outcome.status === "gone") return { state: "SKIPPED", code: outcome.code };
  if (outcome.status === "failed") return { state: "FAILED", code: outcome.code };
  const at = nextAttempt(delivery.attempts + 1, row.createdAt, now, outcome.notBefore);
  return at ? { state: "RETRY", code: outcome.code, at } : { state: "FAILED", code: "gave_up" };
}

async function record(db: Db, delivery: Delivery, settled: Settled, now: Date) {
  if (settled.state === "WAIT") {
    // Quiet hours: not an attempt, only later.
    await db.notificationDelivery.updateMany({
      where: { id: delivery.id, state: "PENDING" },
      data: { nextAt: settled.at },
    });
    return;
  }
  const tried = settled.state !== "SKIPPED";
  const recorded = await db.notificationDelivery.updateMany({
    where: { id: delivery.id, state: "PENDING" },
    data: {
      state: settled.state === "RETRY" ? "PENDING" : settled.state,
      ...(tried ? { attempts: { increment: 1 } } : {}),
      nextAt: settled.state === "RETRY" ? settled.at : now,
      errorCode: settled.state === "SENT" ? null : settled.code,
      ...(settled.state === "SENT" ? { sentAt: now } : {}),
    },
  });
  if (recorded.count && settled.state === "FAILED" && settled.code === "gave_up")
    await alertAdmins(db, delivery, now);
}

/** A delivery that kept failing for a day tells the administrators, once a day per channel. */
async function alertAdmins(db: Db, delivery: Delivery, now: Date) {
  if (delivery.notification.topic === deliveryFailing.key) return;
  await notify(db, deliveryFailing, {
    recipients: await adminRecipients(db),
    subject: { type: "system", id: "delivery" },
    data: { channel: delivery.channel },
    dedupeKey: `system.delivery_failing:${delivery.channel}:${now.toISOString().slice(0, 10)}`,
  });
}

/**
 * One pass over up to `limit` due deliveries, `concurrency` at a time; returns how many were
 * handled per channel.
 */
export async function deliverNotifications(
  db: Db,
  options: DeliveryOptions,
  now = new Date(),
  limit = 50,
  concurrency = DELIVERY_CONCURRENCY,
): Promise<{ push: number }> {
  const counts = { push: 0 };
  const claimed = await claim(db, now, limit);
  if (!claimed.length) return counts;
  const pending = await load(db, claimed);
  // A few at a time: one notification can mean a push to many devices, and each push waits
  // on a push service. Every delivery settles on its own.
  for (let start = 0; start < pending.length; start += concurrency)
    await Promise.all(
      pending.slice(start, start + concurrency).map(async (delivery) => {
        try {
          await record(db, delivery, await attempt(db, delivery, now, options), now);
          counts.push++;
        } catch {
          // The lease runs out and the delivery is tried again; no addresses or content in logs.
          process.stderr.write(`Notification ${delivery.channel.toLowerCase()} delivery failed.\n`);
        }
      }),
    );
  return counts;
}

export function createChannels(db: Db, config: Config): Channels {
  return {
    PUSH: createPushChannel(db, createPushSender(config), pushPublicKey(config) !== null),
  };
}

/**
 * Sends due deliveries on one replica at a time, woken by new ones; a full batch is followed by
 * the next one right away. A new row wakes the job at once (a trigger notifies DELIVERY_TOPIC at
 * commit); the timer only picks up retries and the end of quiet hours, and anything a missed
 * notification left behind.
 */
export function startNotificationDelivery(
  db: Db,
  config: Config,
  coordination?: JobCoordination,
): ScheduledJob {
  const options = { channels: createChannels(db, config), topics: catalog };
  const job: ScheduledJob = every(
    "Notification delivery",
    POLL_MS,
    async () => {
      const counts = await deliverNotifications(db, options);
      if (counts.push >= 50) job.wake();
    },
    {
      initialDelayMs: 5_000,
      ...exclusiveOnTopic(coordination, DELIVERY_TOPIC, UNLISTENED_POLL_MS),
    },
  );
  return job;
}
