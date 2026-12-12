import { z } from "@hono/zod-openapi";
import { categoryKeys, channels } from "./topics.ts";

/** The notification endpoints' HTTP contract: request and response schemas only. */

const category = z.enum(categoryKeys);
const channel = z.enum(channels);
const channelFlags = z.object({ inbox: z.boolean(), push: z.boolean() });

const notificationSchema = z
  .object({
    id: z.uuid(),
    topic: z.string(),
    category,
    title: z.string(),
    body: z.string(),
    /** Dashboard-relative deep link. */
    url: z.string(),
    createdAt: z.iso.datetime(),
    readAt: z.iso.datetime().nullable(),
  })
  .openapi("Notification");
export const inboxSchema = z
  .object({
    items: z.array(notificationSchema),
    nextCursor: z.uuid().nullable(),
    unread: z.number().int(),
  })
  .openapi("NotificationInbox");
export const unreadSchema = z.object({ unread: z.number().int() }).openapi("NotificationUnread");
export const readCountSchema = z
  .object({ read: z.number().int() })
  .openapi("NotificationReadCount");
export const restoredSchema = z
  .object({ restored: z.number().int() })
  .openapi("NotificationsRestored");
export const archivedSchema = z
  .object({ archived: z.number().int() })
  .openapi("NotificationsArchived");
const quietHoursSchema = z
  .object({
    /** Minutes after local midnight, in 15-minute steps. */
    start: z.number().int().min(0).max(1425).multipleOf(15),
    end: z.number().int().min(0).max(1425).multipleOf(15),
    timeZone: z.string().min(1).max(100),
  })
  .refine((value) => value.start !== value.end, { message: "start and end must differ" })
  .openapi("QuietHours");
const pushDeviceSchema = z
  .object({
    id: z.uuid(),
    endpoint: z.string(),
    label: z.string(),
    createdAt: z.iso.datetime(),
    lastSuccessAt: z.iso.datetime().nullable(),
    failing: z.boolean(),
  })
  .openapi("PushDevice");
export const settingsSchema = z
  .object({
    categories: z.array(
      z.object({
        category,
        label: z.string(),
        hint: z.string(),
        /** Channels that cannot be turned off. */
        required: z.array(channel),
        /** Channels this category never uses. */
        unavailable: z.array(channel),
        channels: channelFlags,
      }),
    ),
    quietHours: quietHoursSchema.nullable(),
    push: z.object({ publicKey: z.string().nullable() }),
    devices: z.array(pushDeviceSchema),
  })
  .openapi("NotificationSettings");
export const saveSettingsSchema = z
  .object({
    preferences: z
      .array(z.object({ category, channel, enabled: z.boolean() }).strict())
      .max(categoryKeys.length * channels.length)
      .optional(),
    /** Null turns quiet hours off; omitted leaves them as they are. */
    quietHours: quietHoursSchema.nullable().optional(),
  })
  .strict()
  .openapi("SaveNotificationSettings");
const label = z.string().trim().min(1).max(100);
export const subscribeSchema = z
  .object({
    endpoint: z.url().max(2000),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    label,
  })
  .openapi("PushSubscribe");
export const actSchema = z
  .object({
    token: z.string().min(1).max(100),
    action: z.string().regex(/^[a-z_]{1,40}$/),
  })
  .strict()
  .openapi("NotificationAct");
export const actResultSchema = z
  .object({
    ok: z.boolean(),
    title: z.string().optional(),
    url: z.string().optional(),
    error: z.string().optional(),
  })
  .openapi("NotificationActResult");
export const idParam = z.object({ id: z.uuid() });
export const inboxQuery = z.object({
  category: category.optional(),
  before: z.uuid().optional(),
  archived: z.enum(["true"]).optional(),
  unread: z.enum(["true"]).optional(),
});
export const categoryQuery = z.object({ category: category.optional() });
export const categoryBody = z.object({ category: category.optional() }).strict();
export const idsBody = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict();
export const renameDeviceBody = z.object({ label }).strict();
export const pushSubscribedSchema = z.object({ id: z.uuid() }).openapi("PushSubscribed");

export const logSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        topic: z.string(),
        topicLabel: z.string(),
        title: z.string(),
        recipient: z.object({ id: z.uuid(), username: z.string(), displayName: z.string() }),
        createdAt: z.iso.datetime(),
        channels: z.array(
          z.object({
            channel,
            result: z.enum(["delivered", "failed", "skipped", "pending"]),
            /** A stable code: no_device, turned_off, archived, inactive, stale, gave_up… */
            reason: z.string().nullable(),
            at: z.iso.datetime().nullable(),
          }),
        ),
      }),
    ),
    nextCursor: z.uuid().nullable(),
    /** The topics the 主題 filter offers. */
    topics: z.array(z.object({ key: z.string(), label: z.string() })),
  })
  .openapi("NotificationLog");
const logQuery = {
  topic: z
    .string()
    .regex(/^[a-z]+(\.[a-z_]+)+$/)
    .max(80)
    .optional(),
  channel: channel.optional(),
  before: z.uuid().optional(),
};
export const myLogQuery = z.object(logQuery);
export const adminLogQuery = myLogQuery.extend({ recipient: z.uuid().optional() });
