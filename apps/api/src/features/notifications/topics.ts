import type { z } from "zod";

/**
 * The notification topic registry's types (docs/NOTIFICATIONS.md). Each topic is
 * defined once in code (catalog/<area>.ts); `notify()` writes it, and the delivery job, the inbox
 * and the push action endpoint read it back by key.
 */

export const channels = ["inbox", "push"] as const;
export type Channel = (typeof channels)[number];

/** Preference groups, in the settings matrix's order. */
export const categoryKeys = [
  "account",
  "security",
  "membership",
  "announcements",
  "system",
] as const;
export type Category = (typeof categoryKeys)[number];

export type CategoryInfo = {
  label: string;
  hint: string;
  defaults: Record<Channel, boolean>;
  /** Channels nobody can turn off in this category. */
  required?: readonly Channel[];
  /** Channels this category never uses, whatever is saved. */
  unavailable?: readonly Channel[];
  /** Only administrators receive (and see the switches of) this category. */
  adminOnly?: boolean;
};

// The inbox and push carry every notification; there is no email.
export const categories: Record<Category, CategoryInfo> = {
  account: {
    label: "帳號與權限",
    hint: "帳號開通、角色變更、NAS 開通或停用",
    defaults: { inbox: true, push: true },
  },
  security: {
    label: "安全",
    hint: "新裝置登入、Passkey 與驗證方式變更、權杖快到期",
    defaults: { inbox: true, push: true },
  },
  membership: {
    label: "成員與應用",
    hint: "新帳號建立或啟用、應用負責人轉移",
    defaults: { inbox: true, push: true },
  },
  announcements: {
    label: "公告",
    hint: "成員與管理員發佈的更新、新功能、維護時間與請求",
    // The list and the bell always carry it; push follows the switch (and the poster's choice).
    defaults: { inbox: true, push: true },
    required: ["inbox"],
  },
  system: {
    label: "背景工作",
    hint: "同步失敗、NAS 錯誤、閘道異常、背景工作持續失敗",
    defaults: { inbox: true, push: false },
    adminOnly: true,
  },
};
export const isCategory = (value: string): value is Category =>
  Object.prototype.hasOwnProperty.call(categories, value);

/** Categories a person may receive: administrator topics only for administrators. */
export const visibleCategories = (isAdmin: boolean): Category[] =>
  categoryKeys.filter((key) => isAdmin || !categories[key].adminOnly);

export type Subject = { type: string; id: string };

export type RenderContext = {
  /** The actor's current display name, or null (no actor, or removed). */
  actorName: string | null;
  /** The recipient's time zone for dates in the text. */
  timeZone: string;
};

export type Rendered = { title: string; body: string };

export type ActionContext = { recipientId: string; subject: Subject };

export type TopicAction = {
  /** The button label. */
  title: string;
  /** The follow-up notification's title after it worked, e.g. "已核准". */
  done: string;
  /** Re-checks on the server that the recipient may still do it now. */
  authorize: (context: ActionContext) => Promise<boolean>;
  /** Performs it, checking again atomically; throws when it cannot be done. */
  run: (context: ActionContext) => Promise<void>;
};

export type TopicDefinition<Data> = {
  key: string;
  /** Preferences are per category, so the settings matrix always tells the truth. */
  category: Category;
  /** Only administrators receive it, even in a category members see. */
  adminOnly?: boolean;
  /**
   * Fixed channels for this topic, whatever the category's switches say.
   */
  fixedChannels?: readonly Channel[];
  /** A Keyway session whose push subscriptions this notification skips (the requester's). */
  skipSession?(data: Data): string | undefined;
  /** Validates the data before it is stored, and again before it is rendered. */
  data: z.ZodType<Data>;
  /** Dashboard-relative deep link, e.g. /security/sessions. */
  // Method signatures, so any topic fits a Topic<unknown> catalog entry.
  url(subject: Subject, data: Data): string;
  render(data: Data, context: RenderContext): Rendered;
  /** Per-notification channel choices over the category's switches (see ChannelOverride). */
  channels?(data: Data): ChannelOverride;
  /** One visible push per tag; newer news replaces older. Defaults to the subject. */
  tag?(subject: Subject, data: Data): string;
  /** Buttons a push may show; each completes the action directly with a one-time token. */
  actions?: Record<string, TopicAction>;
  /** Buttons Keyway does not perform: `open` opens the notification's page. */
  remoteActions?: Record<string, RemoteAction>;
};

/**
 * A notification's own channel choice, over the recipient's switches: "off" leaves a channel out
 * (the poster did not ask for it). Anything else follows the category as usual.
 */
export type ChannelOverride = { push?: "off" | undefined };

export type RemoteAction = { title: string; kind: "open"; done?: string };

export type Topic<Data = unknown> = TopicDefinition<Data>;

export function defineTopic<Data>(definition: TopicDefinition<Data>): Topic<Data> {
  if (!/^[a-z]+(\.[a-z_]+)+$/.test(definition.key)) throw new Error("Invalid topic key");
  return definition;
}

/**
 * Whether a channel is on for a topic: its fixed channels, else the notification's own choice
 * (`override`), else as for its category.
 */
export function topicChannelEnabled(
  topic: Pick<Topic<unknown>, "category" | "fixedChannels">,
  channel: Channel,
  saved: Partial<Record<Channel, boolean>> | undefined,
  override?: ChannelOverride,
): boolean {
  if (topic.fixedChannels) return topic.fixedChannels.includes(channel);
  if (channel === "push" && override?.push === "off") return false;
  return channelEnabled(topic.category, channel, saved);
}

/** Whether a channel is on for a category: required, the saved switch, or the default. */
export function channelEnabled(
  category: Category,
  channel: Channel,
  saved: Partial<Record<Channel, boolean>> | undefined,
): boolean {
  const info = categories[category];
  if (info.unavailable?.includes(channel)) return false;
  if (info.required?.includes(channel)) return true;
  return saved?.[channel] ?? info.defaults[channel];
}
