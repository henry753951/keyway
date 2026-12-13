import {
  AppWindow,
  HandHelping,
  Megaphone,
  RefreshCcw,
  Sparkles,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { ApiError } from "@/api/client";
import { schemas } from "@/api/contract";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import type { Announcement, AnnouncementSummary, Category } from "./client";

/** The categories in the order the composer offers them (the API's names). */
export const categories: { value: Category; label: string; icon: LucideIcon }[] = [
  { value: "UPDATE", label: "更新", icon: RefreshCcw },
  { value: "FEATURE", label: "新功能", icon: Sparkles },
  { value: "NEW_APP", label: "新應用", icon: AppWindow },
  { value: "MAINTENANCE", label: "維護", icon: Wrench },
  { value: "REQUEST", label: "請大家協助", icon: HandHelping },
];
export const categoryLabel = (value: Category | null) =>
  categories.find((item) => item.value === value)?.label ?? "公告";
export const categoryIcon = (value: Category | null): LucideIcon =>
  categories.find((item) => item.value === value)?.icon ?? Megaphone;

/** 「剛剛」「3 小時前」, older ones as a short date. */
export function postedWhen(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`;
  return formatShortDate(iso);
}

const dayTime = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const timeOnly = new Intl.DateTimeFormat("zh-TW", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** 「12/8（週一）22:00 – 02:00」: the end's date only when it is another day. */
export function windowText(window: { start: string; end: string }): string {
  const start = new Date(window.start);
  const end = new Date(window.end);
  return `${dayTime.format(start)} – ${(sameDay(start, end) ? timeOnly : dayTime).format(end)}`;
}

/** Where a maintenance window stands now. */
export function windowState(
  window: { start: string; end: string },
  now = Date.now(),
): "upcoming" | "now" | "over" {
  if (now < Date.parse(window.start)) return "upcoming";
  return now < Date.parse(window.end) ? "now" : "over";
}

export const authorName = (item: Pick<AnnouncementSummary, "author" | "mine">) =>
  item.mine ? "你" : (item.author?.displayName ?? "已移除的帳號");

/** 「所有人」, or the roles and people it names. */
export function audienceText(audience: Announcement["audience"]): string {
  if (audience.all) return "所有人";
  const names = [
    ...audience.roles.map((role) => role.name),
    ...audience.people.map((person) => person.displayName),
  ];
  if (!names.length) return "沒有對象";
  return names.length > 4
    ? `${names.slice(0, 4).join("、")} 等 ${names.length} 個`
    : names.join("、");
}

/** The list's toolbar state in the URL (`?category=MAINTENANCE&status=expired&q=NAS`). */
export type ListQuery = { q: string; category: string; status: string };
export const listQueryDefaults: ListQuery = { q: "", category: "all", status: "current" };

/** What the toolbar keeps: the category and the words, over what the API returned. */
export function filterAnnouncements(
  items: AnnouncementSummary[],
  query: Pick<ListQuery, "q" | "category">,
): AnnouncementSummary[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(
    (item) =>
      (query.category === "all" || item.category === query.category) &&
      words.every((word) =>
        `${item.title} ${item.excerpt} ${item.author?.displayName ?? ""}`
          .toLowerCase()
          .includes(word),
      ),
  );
}

/** 置頂 first, then the rest newest first (the API's order), as two groups. */
export function groupAnnouncements(items: AnnouncementSummary[]) {
  return {
    pinned: items.filter((item) => item.pinned),
    rest: items.filter((item) => !item.pinned),
  };
}

/** The sidebar badge's text: nothing at zero, 99+ past 99. */
export const badgeText = (count: number | undefined) =>
  !count || count < 1 ? null : count > 99 ? "99+" : String(count);

const parseLimited = (body: unknown) => schemas.AnnouncementRateLimited.safeParse(body);

/** The API's refusals in a line each. */
export function announcementError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return errorMessage(error, fallback);
  switch (error.code) {
    case "rate_limited": {
      const parsed = parseLimited(error.body);
      if (!parsed.success) return "發佈太多次了，請稍後再試。";
      const { scope, limit, retryAt } = parsed.data;
      const then = `，${dayTime.format(new Date(retryAt))} 後可以再發佈`;
      if (scope === "site") return `今天全站的公告已達上限${then}。`;
      if (scope === "hour") return `一小時最多發佈 ${limit} 則${then}。`;
      return `一天最多發佈 ${limit} 則${then}。`;
    }
    case "email_not_configured":
      return "寄信服務尚未設定，請先關閉強制 Email 通知。";
    case "audience_empty":
      return "請選擇要給誰看。";
    case "unknown_role":
    case "unknown_person":
      return "有對象已不存在，請重新選擇。";
    case "invalid_link":
      return "連結只能是 https、mailto 或 Keyway 內的頁面。";
    case "expiry_in_past":
      return "下架時間要在現在之後。";
    case "audience_all_admin_only":
      return "只有管理員能對所有人發公告。";
    case "pin_admin_only":
      return "只有管理員可以置頂。";
    case "not_found":
      return "這則公告已刪除。";
    case "body_too_large":
      return "內容太長，請縮短後再發佈。";
    default:
      return errorMessage(error, fallback);
  }
}
