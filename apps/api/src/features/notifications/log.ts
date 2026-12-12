import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { catalog, adminOnlyTopic, renderStored } from "./catalog.ts";
import { categories, visibleCategories, type Channel } from "./topics.ts";

/**
 * 通知紀錄: what was sent, to whom, on which channel, and how each channel ended. Rows are the
 * notifications themselves (archived ones included), so the log keeps what the inbox keeps:
 * 30 days (retention), never more. Administrators read everyone's; each person reads their own.
 */

const PAGE = 50;

export type LogResult = "delivered" | "failed" | "skipped" | "pending";

export type LogChannel = {
  channel: Channel;
  result: LogResult;
  /** A stable code (no_device, turned_off, archived, gave_up…), never provider text. */
  reason: string | null;
  /** When it was delivered (the inbox: when it was written). */
  at: string | null;
};

export type LogFilter = {
  /** Only one person's notifications (the viewer's own log always sets it). */
  recipientId?: string | undefined;
  topic?: string | undefined;
  /** Notifications that used this channel. */
  channel?: Channel | undefined;
  before?: string | undefined;
};

const topicLabels: Record<string, string> = {
  "account.activated": "帳號啟用",
  "account.nas_disabled": "NAS 停用",
  "account.nas_enabled": "NAS 開通",
  "account.roles_changed": "角色變更",
  "announcement.posted": "公告",
  "membership.app_owner_transferred": "應用負責人",
  "membership.user_activated": "新成員啟用",
  "membership.user_created": "新帳號",
  "security.access_token_expiring": "存取權杖到期",
  "security.api_token_expiring": "API 權杖到期",
  "security.email_changed": "Email 變更",
  "security.linked_account_changed": "連結帳號變更",
  "security.mfa_changed": "驗證方式變更",
  "security.new_sign_in": "新裝置登入",
  "security.passkey_added": "新增 Passkey",
  "security.passkey_removed": "移除 Passkey",
  "alerts.system_alert": "系統告警",
  "system.background_job_failing": "背景工作失敗",
  "system.delivery_failing": "通知送出失敗",
  "system.gateway_agent_unhealthy": "閘道異常",
  "system.inventory_failed": "同步失敗",
  "system.nas_sync_error": "NAS 同步錯誤",
};

/** Filtering and pagination share the current viewer's topic and category restrictions. */
export function logTopics(isAdmin: boolean) {
  return [...catalog.values()]
    .filter((topic) => isAdmin || !adminOnlyTopic(topic))
    .map((topic) => ({
      key: topic.key,
      label: topicLabels[topic.key] ?? categories[topic.category].label,
    }));
}

function logWhere(filter: LogFilter, isAdmin: boolean): Prisma.NotificationWhereInput {
  const keys = logTopics(isAdmin).map((topic) => topic.key);
  return {
    createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    ...(filter.recipientId ? { recipientId: filter.recipientId } : {}),
    category: { in: visibleCategories(isAdmin) },
    topic: { in: keys.filter((key) => !filter.topic || filter.topic === key) },
    ...(filter.channel === "inbox"
      ? { inbox: true }
      : filter.channel === "push"
        ? { deliveries: { some: { channel: "PUSH" } } }
        : {}),
  };
}

const results = {
  PENDING: "pending",
  SENT: "delivered",
  SKIPPED: "skipped",
  FAILED: "failed",
} as const;

/** Newest first; null when the cursor is not a row this filter can see. */
export async function listNotificationLog(db: Db, filter: LogFilter, isAdmin: boolean) {
  const where = logWhere(filter, isAdmin);
  const cursor = filter.before
    ? await db.notification.findFirst({
        where: { ...where, id: filter.before },
        select: { id: true },
      })
    : null;
  if (filter.before && !cursor) return null;
  const rows = await db.notification.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
    select: {
      id: true,
      topic: true,
      category: true,
      subjectType: true,
      subjectId: true,
      actorId: true,
      data: true,
      inbox: true,
      createdAt: true,
      recipient: {
        select: {
          id: true,
          username: true,
          displayName: true,
          notificationSettings: { select: { timeZone: true } },
        },
      },
      deliveries: { select: { channel: true, state: true, errorCode: true, sentAt: true } },
    },
  });
  const page = rows.slice(0, PAGE);
  const actorIds = [...new Set(page.flatMap((row) => (row.actorId ? [row.actorId] : [])))];
  const actors = new Map(
    (actorIds.length
      ? await db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, displayName: true },
        })
      : []
    ).map((actor) => [actor.id, actor.displayName]),
  );
  return {
    items: page.map((row) => {
      const rendered = renderStored(row, {
        actorName: (row.actorId && actors.get(row.actorId)) || null,
        timeZone: row.recipient.notificationSettings?.timeZone ?? "Asia/Taipei",
      });
      const channels: LogChannel[] = [
        row.inbox
          ? { channel: "inbox", result: "delivered", reason: null, at: row.createdAt.toISOString() }
          : { channel: "inbox", result: "skipped", reason: "turned_off", at: null },
      ];
      for (const delivery of row.deliveries) {
        channels.push({
          channel: "push",
          result: results[delivery.state],
          reason: delivery.errorCode,
          at: delivery.sentAt?.toISOString() ?? null,
        });
      }
      return {
        id: row.id,
        topic: row.topic,
        topicLabel: topicLabels[row.topic] ?? "通知",
        title: rendered?.title ?? topicLabels[row.topic] ?? "通知",
        recipient: {
          id: row.recipient.id,
          username: row.recipient.username,
          displayName: row.recipient.displayName,
        },
        createdAt: row.createdAt.toISOString(),
        channels,
      };
    }),
    nextCursor: rows.length > PAGE ? page.at(-1)!.id : null,
  };
}
