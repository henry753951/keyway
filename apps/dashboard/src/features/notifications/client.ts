import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type InboxItem = components["schemas"]["Notification"];
export type Inbox = components["schemas"]["NotificationInbox"];
export type NotificationSettings = components["schemas"]["NotificationSettings"];
export type CategoryRow = NotificationSettings["categories"][number];
export type Category = InboxItem["category"];
export type Channel = keyof CategoryRow["channels"];
export const categoryValues = [
  "account",
  "security",
  "membership",
  "announcements",
  "system",
] as const satisfies readonly Category[];
export const channelValues = ["inbox", "push"] as const satisfies readonly Channel[];
export type PushDevice = components["schemas"]["PushDevice"];
export type QuietHours = components["schemas"]["QuietHours"];

export async function getInbox(
  options: {
    category?: Category | undefined;
    before?: string | undefined;
    unreadOnly?: boolean;
    archived?: boolean;
  },
  signal?: AbortSignal,
): Promise<Inbox> {
  const query = new URLSearchParams();
  if (options.category) query.set("category", options.category);
  if (options.archived) query.set("archived", "true");
  if (options.unreadOnly) query.set("unread", "true");
  if (options.before) query.set("before", options.before);
  return parseAs(schemas.NotificationInbox)(
    await request(`/notifications${query.size ? `?${query}` : ""}`, { signal }),
  );
}

export async function getUnreadCount(signal?: AbortSignal): Promise<number> {
  return parseAs(schemas.NotificationUnread)(
    await request("/notifications/unread-count", { signal }),
  ).unread;
}

export async function markRead(ids: string[]): Promise<void> {
  await request("/notifications/read", { ...jsonBody("POST", { ids }), invalidate: false });
}

export async function markAllRead(category?: Category): Promise<void> {
  await request("/notifications/read-all", {
    ...jsonBody("POST", category ? { category } : {}),
    invalidate: false,
  });
}

export async function restoreNotifications(ids: string[]) {
  return parseAs(schemas.NotificationsRestored)(
    await request("/notifications/restore", { ...jsonBody("POST", { ids }), invalidate: false }),
  ).restored;
}
/** Archives the signed-in person's own notifications; returns how many were removed. */
export async function archiveNotifications(ids: string[]): Promise<number> {
  return parseAs(schemas.NotificationsArchived)(
    await request("/notifications/archive", { ...jsonBody("POST", { ids }), invalidate: false }),
  ).archived;
}

/** How many read notifications 封存已讀 would delete (in a category, or all). */
export async function getReadCount(category?: Category, signal?: AbortSignal): Promise<number> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return parseAs(schemas.NotificationReadCount)(
    await request(`/notifications/read-count${query}`, { signal }),
  ).read;
}

export async function clearRead(category?: Category): Promise<number> {
  return parseAs(schemas.NotificationsArchived)(
    await request("/notifications/archive-read", {
      ...jsonBody("POST", category ? { category } : {}),
      invalidate: false,
    }),
  ).archived;
}

const parseSettings = parseAs(schemas.NotificationSettings);

/** The settings read's cache key; the settings page and the device setup share it. */
export const notificationSettingsKey = ["notifications", "settings"] as const;

export async function getNotificationSettings(signal?: AbortSignal) {
  return parseSettings(await request("/me/notification-preferences", { signal }));
}

export async function saveNotificationSettings(input: {
  preferences?: { category: Category; channel: Channel; enabled: boolean }[];
  quietHours?: QuietHours | null;
}): Promise<NotificationSettings> {
  return parseSettings(
    await request("/me/notification-preferences", { ...jsonBody("PUT", input), invalidate: false }),
  );
}

export async function subscribeDevice(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  label: string;
}): Promise<string> {
  return parseAs(schemas.PushSubscribed)(
    await request("/me/push-subscriptions", jsonBody("POST", input)),
  ).id;
}

export async function renameDevice(id: string, label: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}`, jsonBody("PATCH", { label }));
}

export async function removeDevice(id: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function testDevice(id: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}/test`, {
    method: "POST",
    invalidate: false,
  });
}

export type NotificationLog = components["schemas"]["NotificationLog"];
export type LogEntry = NotificationLog["items"][number];
export type LogChannel = LogEntry["channels"][number];
export type LogQuery = {
  /** An account id: only their notifications (administrators). */
  recipient?: string | undefined;
  topic?: string | undefined;
  channel?: Channel | undefined;
  before?: string | undefined;
};

/** 通知紀錄: the viewer's own (`mine`), or everyone's for administrators. */
export async function getNotificationLog(
  scope: "mine" | "all",
  options: LogQuery,
  signal?: AbortSignal,
): Promise<NotificationLog> {
  const query = new URLSearchParams();
  if (options.recipient && scope === "all") query.set("recipient", options.recipient);
  if (options.topic) query.set("topic", options.topic);
  if (options.channel) query.set("channel", options.channel);
  if (options.before) query.set("before", options.before);
  const path = scope === "all" ? "/admin/notification-log" : "/me/notification-log";
  return parseAs(schemas.NotificationLog)(
    await request(`${path}${query.size ? `?${query}` : ""}`, { signal }),
  );
}
