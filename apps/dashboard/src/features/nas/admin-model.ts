import type { StatusTone } from "@/components/status-text";
import { nasStatus, type NasOverview } from "./client";

/** The NAS admin pages, from the URL below /admin/nas. */
export const NAS_BASE = "/admin/nas";
export type NasView =
  | { name: "list" }
  | { name: "account"; id: string }
  | { name: "settings" }
  | { name: "sso" }
  | { name: "sso-edit" };

/** The section's tabs: 帳號 (the list and each account) and 設定 (connection, SSO, groups). */
export type NasTab = "accounts" | "settings";
export const nasTabOf = (view: NasView): NasTab =>
  view.name === "list" || view.name === "account" ? "accounts" : "settings";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseNasView(pathname: string): NasView {
  const parts = pathname.slice(NAS_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "sso") return parts[1] === "edit" ? { name: "sso-edit" } : { name: "sso" };
  if (parts[0] && uuid.test(parts[0])) return { name: "account", id: parts[0].toLowerCase() };
  return { name: "list" };
}

export function nasViewPath(view: NasView): string {
  switch (view.name) {
    case "list":
      return NAS_BASE;
    case "account":
      return `${NAS_BASE}/${view.id}`;
    case "settings":
      return `${NAS_BASE}/settings`;
    case "sso":
      return `${NAS_BASE}/sso`;
    case "sso-edit":
      return `${NAS_BASE}/sso/edit`;
  }
}

export function nasParent(view: NasView): NasView {
  if (view.name === "sso-edit") return { name: "sso" };
  if (view.name === "sso") return { name: "settings" };
  return { name: "list" };
}

/** Slide only between levels; the two tabs are one level. */
export const nasDepth = (view: NasView) =>
  view.name === "list" || view.name === "settings"
    ? 0
    : view.name === "sso"
      ? 1
      : view.name === "sso-edit"
        ? 2
        : 1;

export type NasItem = NasOverview["items"][number];
export type NasFilter = "all" | "admin" | "member" | "problem";
export const nasFilters: { value: NasFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "admin", label: "管理員" },
  { value: "member", label: "成員" },
  { value: "problem", label: "異常" },
];

/** Something an admin should look at: a failed sync. */
export const needsAttention = (item: NasItem) => item.status === "ERROR";

export function matchesNasFilter(item: NasItem, filter: NasFilter, query: string): boolean {
  if (filter === "admin" && item.tier !== "ADMIN") return false;
  if (filter === "member" && item.tier !== "MEMBER") return false;
  if (filter === "problem" && !needsAttention(item)) return false;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.displayName, item.keywayUsername, item.username, item.nasUid?.toString() ?? ""].some(
    (value) => value.toLowerCase().includes(needle),
  );
}

/** Problems first, switched-off accounts last; otherwise by name. */
export function sortNasItems(items: readonly NasItem[]): NasItem[] {
  const rank = (item: NasItem) =>
    item.status === "ERROR" ? 0 : item.status === "DISABLED" ? 2 : 1;
  return [...items].sort(
    (a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName, "zh-Hant"),
  );
}

export const nasTone: Record<NasItem["status"], StatusTone> = {
  ACTIVE: "good",
  APPLYING: "pending",
  ERROR: "bad",
  DISABLED: "quiet",
};

function nasDisplayState(item: NasItem) {
  if (
    item.linked &&
    item.userStatus === "PENDING" &&
    (item.status === "ACTIVE" || item.status === "APPLYING")
  )
    return "PENDING";
  return item.status;
}

export function nasBadge(item: NasItem) {
  if (nasDisplayState(item) === "PENDING") return { label: "待啟用", tone: "pending" } as const;
  return { label: nasStatus[item.status], tone: nasTone[item.status] };
}

const errorText: Record<string, string> = {
  nas_not_configured: "NAS 連線尚未設定。",
  nas_unavailable: "連不上 NAS。",
  nas_timeout: "NAS 沒有在時間內回應。",
  nas_invalid_response: "NAS 的回應格式不符，沒有變更帳號。",
  nas_response_limit: "NAS 的回應超過上限。",
  nas_username_exists: "NAS 上已有同名帳號，且不是 Keyway 建立的。",
  nas_account_not_owned: "NAS 帳號識別資料不符，請核對原帳號。",
  nas_account_recovery_incomplete: "NAS 帳號太多，無法確認是哪一個。",
  nas_linked_disabled: "原帳號已停用，請在 DSM 確認。",
  nas_account_missing: "NAS 上找不到這個帳號。",
  nas_group_update_failed: "NAS 沒有接受群組變更。",
  nas_group_verification_failed: "群組變更後核對不符。",
  nas_state_verification_failed: "帳號啟用狀態核對不符。",
};

/** What went wrong, in words; DSM's own codes are not shown. */
export const describeNasError = (code: string | null) =>
  (code && errorText[code]) ?? "同步沒有完成。";

/** "● 已連線 · 自動同步 · 5 個帳號": the dot follows the connection. */
export function nasStatusLine(data: NasOverview): { tone: StatusTone; parts: string[] } {
  return {
    tone: data.configured ? "good" : "quiet",
    parts: [
      data.configured ? "已連線" : "尚未設定連線",
      data.automaticSync ? "自動同步" : "自動同步關閉",
      `${data.items.length} 個帳號`,
    ],
  };
}

/** At most one thing that needs doing, in priority order; null when all is well. */
export function nasNotice(
  data: NasOverview,
): { text: string; action: "settings" | "problems" } | null {
  if (!data.configured) return { text: "NAS 連線尚未設定，目前只能查看。", action: "settings" };
  // Deleted from the app directory: nobody can sign in to DSM until it is recreated.
  if (!data.app && data.appDeletedAt)
    return { text: "NAS 登入已刪除，需要重新建立。", action: "settings" };
  const failed = data.items.filter(needsAttention).length;
  if (failed) return { text: `${failed} 個帳號同步失敗`, action: "problems" };
  if (!data.automaticSync)
    return { text: "自動同步未啟用，新的 NAS 權限暫不會套用。", action: "settings" };
  if (!data.app) return { text: "尚未設定 NAS 單一登入。", action: "settings" };
  return null;
}

/** NAS 帳號's toolbar state in the URL (`?q=lin&tier=ADMIN&state=ERROR&sort=name`). */
export type NasQuery = {
  q: string;
  tier: "all" | NasItem["tier"];
  state: "all" | ReturnType<typeof nasDisplayState>;
  sort: "attention" | "name";
};
export const nasQueryDefaults: NasQuery = { q: "", tier: "all", state: "all", sort: "attention" };

const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

export function normalizeNasQuery(query: NasQuery): NasQuery {
  return {
    q: query.q,
    tier: pick(query.tier, ["all", "MEMBER", "ADMIN"], "all"),
    state: pick(query.state, ["all", "PENDING", "ACTIVE", "APPLYING", "ERROR", "DISABLED"], "all"),
    sort: pick(query.sort, ["attention", "name"], "attention"),
  };
}

export const isNasQueryNarrowed = (query: NasQuery) =>
  query.q.trim() !== "" || query.tier !== "all" || query.state !== "all";

/** The accounts a toolbar state shows: problems first (or by name), then filtered. */
export function filterNasItems(items: readonly NasItem[], query: NasQuery): NasItem[] {
  const ordered =
    query.sort === "name"
      ? [...items].sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-Hant"))
      : sortNasItems(items);
  return ordered.filter(
    (item) =>
      (query.tier === "all" || item.tier === query.tier) &&
      (query.state === "all" || nasDisplayState(item) === query.state) &&
      matchesNasFilter(item, "all", query.q),
  );
}
