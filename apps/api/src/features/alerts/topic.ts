import { z } from "zod";
import { defineTopic } from "../notifications/topics.ts";
import { HINT_MAX, SUMMARY_MAX, TITLE_MAX } from "./copy.ts";

/** At most this many alerts are listed in one notification; the rest are counted. */
export const LISTED_ALERTS = 5;
/** A webhook carries at most 200 alerts (webhook.ts MAX_ALERTS). */
export const MAX_FINGERPRINTS = 200;

const text = (max: number) => z.string().transform((value) => value.slice(0, max));

export const systemAlertData = z.object({
  status: z.enum(["firing", "resolved"]),
  severity: z.enum(["critical", "warning"]),
  /** How many alerts changed to this status in the group (listed or not). */
  count: z.number().int().min(1),
  alerts: z
    .array(
      z.object({
        title: text(TITLE_MAX),
        summary: text(SUMMARY_MAX),
        hint: text(HINT_MAX),
        startsAt: z.string().max(40),
        endsAt: z.string().max(40).nullable(),
        /** Alertmanager's fingerprint, so a later resolve can mark it in place. */
        fingerprint: z.string().max(64).optional(),
      }),
    )
    .min(1)
    .max(LISTED_ALERTS),
  /** Every alert's fingerprint (listed or not): the notification resolves once all have. */
  fingerprints: z.array(z.string().max(64)).max(MAX_FINGERPRINTS).optional(),
  /** When the last of them resolved: the firing notification, updated in place. */
  resolvedAt: z.string().max(40).nullable().optional(),
});
export type SystemAlertData = z.infer<typeof systemAlertData>;

function formatTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function duration(from: string, to: string | null): string | null {
  if (!to) return null;
  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 1) return "不到 1 分鐘";
  if (minutes < 120) return `${minutes} 分鐘`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} 小時`;
  return `${Math.round(minutes / (24 * 60))} 天`;
}

/**
 * One notification per critical firing of an Alertmanager group. When its alerts resolve, the same
 * notification turns into 已恢復 in place (no new row, no push).
 */
export const systemAlert = defineTopic({
  key: "alerts.system_alert",
  fixedChannels: ["inbox"],
  category: "system",
  data: systemAlertData,
  url: () => "/status",
  tag: (subject) => `alerts:${subject.id}`,
  render: (data, context) => {
    const [first] = data.alerts;
    if (!first) return { title: "系統告警", body: "" };
    const many = data.count > 1;
    const subject = many ? `${first.title}等 ${data.count} 項` : first.title;
    const list = data.alerts.map((alert) => `・${alert.title}`).join("\n");
    const unlisted = data.count - data.alerts.length;
    const more = unlisted > 0 ? `\n另有 ${unlisted} 項未列出。` : "";
    if (data.status === "resolved") {
      const lasted = duration(first.startsAt, first.endsAt ?? data.resolvedAt ?? null);
      return {
        title: `已恢復：${subject}`,
        body: many
          ? `以下告警都已解除：\n${list}${more}`
          : `${formatTime(first.startsAt, context.timeZone)} 起的告警已解除${lasted ? `，持續約 ${lasted}` : ""}。`,
      };
    }
    const level = data.severity === "critical" ? "嚴重：" : "";
    const hint = first.hint ? `\n建議：${first.hint}` : "";
    return {
      title: subject,
      body: many
        ? `${level}${list}${more}${hint}`
        : `${level}${first.summary || "監控規則觸發。"}${hint}\n${formatTime(first.startsAt, context.timeZone)} 起。`,
    };
  },
});
