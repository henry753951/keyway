import * as automation from "./catalog/automation.ts";
import * as account from "./catalog/account.ts";
import * as announcements from "./catalog/announcements.ts";
import * as membership from "./catalog/membership.ts";
import * as security from "./catalog/security.ts";
import * as system from "./catalog/system.ts";
import {
  categories,
  type ChannelOverride,
  type Rendered,
  type RenderContext,
  type Topic,
} from "./topics.ts";

/**
 * Every Keyway notification topic. Data holds only what the text needs — no secrets, codes
 * or tokens — and every URL is a dashboard page that only shows; nothing changes on open.
 *
 * Topics live in catalog/<area>.ts, where every export is a topic: adding one is a single
 * new export there. A new area file is listed in `areas` and re-exported below.
 */

export * from "./catalog/account.ts";
export * from "./catalog/announcements.ts";
export * from "./catalog/membership.ts";
export * from "./catalog/security.ts";
export * from "./catalog/system.ts";

export * from "./catalog/automation.ts";
const areas = [automation, account, security, membership, announcements, system];

export type Catalog = ReadonlyMap<string, Topic<unknown>>;
export const catalog: Catalog = collect(areas.flatMap((area) => Object.values(area)));

function collect(topics: readonly Topic<unknown>[]): Catalog {
  const byKey = new Map<string, Topic<unknown>>();
  for (const topic of topics) {
    if (byKey.has(topic.key)) throw new Error(`Duplicate notification topic: ${topic.key}`);
    byKey.set(topic.key, topic);
  }
  return byKey;
}

/** Whether only administrators receive a topic. */
export const adminOnlyTopic = (topic: Topic<unknown>) =>
  Boolean(topic.adminOnly || categories[topic.category].adminOnly);

export type StoredNotification = {
  topic: string;
  subjectType: string;
  subjectId: string;
  data: unknown;
};

/** Renders a stored row; null for an unknown topic or data that no longer validates. */
export function renderStored(
  row: StoredNotification,
  context: RenderContext,
  topics: Catalog = catalog,
):
  | (Rendered & {
      topic: Topic<unknown>;
      tag: string;
      skipSession?: string | undefined;
      override: ChannelOverride | undefined;
    })
  | null {
  const topic = topics.get(row.topic);
  if (!topic) return null;
  const parsed = topic.data.safeParse(row.data);
  if (!parsed.success) return null;
  const subject = { type: row.subjectType, id: row.subjectId };
  return {
    ...topic.render(parsed.data, context),
    override: topic.channels?.(parsed.data),
    topic,
    tag: topic.tag?.(subject, parsed.data) ?? `${row.topic}:${row.subjectId}`,
    skipSession: topic.skipSession?.(parsed.data),
  };
}
