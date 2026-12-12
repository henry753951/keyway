import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import type { Viewer } from "./inbox.ts";
import { savedPreferences, toChannelEnum } from "./notify.ts";
import { isTimeZone, type QuietHours } from "./schedule.ts";
import {
  categories,
  channelEnabled,
  channels,
  isCategory,
  visibleCategories,
  type Channel,
} from "./topics.ts";
import { pushPublicKey } from "./web-push.ts";

/** 我的帳號 › 通知: the category × channel matrix, quiet hours, and the device list. */

export async function notificationSettings(db: Db, config: Config, viewer: Viewer) {
  const visible = visibleCategories(viewer.isAdmin);
  const [saved, settings, devices] = await Promise.all([
    Promise.all(visible.map((category) => savedPreferences(db, [viewer.userId], category))),
    db.notificationSettings.findUnique({ where: { userId: viewer.userId } }),
    db.pushSubscription.findMany({
      where: { userId: viewer.userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        endpoint: true,
        label: true,
        createdAt: true,
        lastSuccessAt: true,
        failures: true,
      },
    }),
  ]);
  return {
    categories: visible.map((category, index) => {
      const mine = saved[index]!.get(viewer.userId) ?? {};
      const info = categories[category];
      const required = [...(info.required ?? [])];
      const unavailable = [...(info.unavailable ?? [])];
      return {
        category,
        label: info.label,
        hint: info.hint,
        required,
        unavailable,
        channels: Object.fromEntries(
          channels.map((channel) => [channel, channelEnabled(category, channel, mine)]),
        ) as Record<Channel, boolean>,
      };
    }),
    quietHours:
      settings?.quietStart != null && settings.quietEnd != null
        ? { start: settings.quietStart, end: settings.quietEnd, timeZone: settings.timeZone }
        : null,
    push: { publicKey: pushPublicKey(config) },
    devices: devices.map((device) => ({
      id: device.id,
      endpoint: device.endpoint,
      label: device.label,
      createdAt: device.createdAt.toISOString(),
      lastSuccessAt: device.lastSuccessAt?.toISOString() ?? null,
      failing: device.failures > 0,
    })),
  };
}

export type PreferenceChange = { category: string; channel: Channel; enabled: boolean };

export type SettingsChange = {
  preferences?: readonly PreferenceChange[] | undefined;
  /** Null turns quiet hours off; undefined leaves them as they are. */
  quietHours?: QuietHours | null | undefined;
};

export type SettingsError =
  | "invalid_category"
  | "required_channel"
  | "unavailable_channel"
  | "invalid_quiet_hours";

/**
 * Why a change cannot be saved, or null: a category the viewer cannot receive, turning off a
 * required channel, turning on one the category never uses, or malformed quiet hours.
 */
export function settingsError(isAdmin: boolean, input: SettingsChange): SettingsError | null {
  const visible = visibleCategories(isAdmin);
  for (const change of input.preferences ?? []) {
    if (!isCategory(change.category) || !visible.includes(change.category))
      return "invalid_category";
    if (!change.enabled && categories[change.category].required?.includes(change.channel))
      return "required_channel";
    if (change.enabled && categories[change.category].unavailable?.includes(change.channel))
      return "unavailable_channel";
  }
  const quiet = input.quietHours;
  if (
    quiet &&
    (![quiet.start, quiet.end].every(
      (minute) => Number.isInteger(minute) && minute >= 0 && minute < 1440 && minute % 15 === 0,
    ) ||
      quiet.start === quiet.end ||
      !isTimeZone(quiet.timeZone))
  )
    return "invalid_quiet_hours";
  return null;
}

/** Saves switches and, when given, quiet hours. Nothing is saved when any part is invalid. */
export async function saveNotificationSettings(
  db: Db,
  viewer: Viewer,
  input: SettingsChange,
): Promise<"saved" | SettingsError> {
  const error = settingsError(viewer.isAdmin, input);
  if (error) return error;
  const quiet = input.quietHours;
  await db.$transaction(async (tx) => {
    for (const change of input.preferences ?? []) {
      const key = {
        userId: viewer.userId,
        category: change.category,
        channel: toChannelEnum[change.channel],
      };
      await tx.notificationPreference.upsert({
        where: { userId_category_channel: key },
        create: { ...key, enabled: change.enabled },
        update: { enabled: change.enabled },
      });
    }
    if (quiet !== undefined) {
      const data = quiet
        ? { quietStart: quiet.start, quietEnd: quiet.end, timeZone: quiet.timeZone }
        : { quietStart: null, quietEnd: null };
      await tx.notificationSettings.upsert({
        where: { userId: viewer.userId },
        create: { userId: viewer.userId, ...data },
        update: data,
      });
    }
  });
  return "saved";
}
