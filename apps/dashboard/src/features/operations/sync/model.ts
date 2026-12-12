import type { SyncJob, SyncOverview } from "@/api/contract";
import { formatShortDate } from "@/lib/format-date";
import type { StatusTone } from "@/components/status-text";
import type { GithubPeople, GithubPerson } from "../client";

export type SyncTone = StatusTone;

/** How a tone is drawn: all well is quiet, never green (a normal state says nothing). */
export const shownTone = (tone: SyncTone): StatusTone => (tone === "good" ? "quiet" : tone);

export const failureText: Record<string, string> = {
  authentication_failed: "憑證已失效，請更新伺服器上的專用憑證。",
  permission_denied: "同步憑證缺少所需的權限。",
  provider_unavailable: "暫時連不上，會自動重試；仍保留上次的資料。",
  rate_limited: "對方要求稍後再試，冷卻後會自動重試。",
  invalid_provider_response: "回應格式不符，沒有覆寫原有資料。",
  account_mismatch: "組織或帳號設定與既有資料不符。",
  not_configured: "尚未設定專用憑證。",
  membership_review_required: "有成員資格需要管理員核對。",
  desired_state_changed: "帳號或角色剛變更，下次同步會依最新設定處理。",
  lease_expired: "工作沒有在期限內完成，請再更新一次。",
  limit_exceeded: "資料超過單次同步上限，請管理員確認。",
};
export const describeFailure = (code: string) => failureText[code] ?? "工作沒有完成。";

const relative = new Intl.RelativeTimeFormat("zh-TW", { numeric: "auto" });

/** "剛剛", "3 分鐘前", "2 小時後"; a date once it is more than a day away. */
export function relativeTime(value: string, now: number): string {
  const diff = new Date(value).getTime() - now;
  if (Number.isNaN(diff)) return "時間格式不符";
  const minutes = Math.round(diff / 60_000);
  if (Math.abs(minutes) < 1) return "剛剛";
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return formatShortDate(value);
}

export const isActive = (job: SyncJob) => job.status === "queued" || job.status === "running";

type Source = SyncOverview["sources"][number];

/** A source's health in one line, and when it last and next syncs. */
export function sourceHealth(
  source: Source,
  jobs: SyncJob[],
  intervalMinutes: number,
  now: number,
): { label: string; tone: SyncTone; problem: string | null; timing: string[] } {
  const latest = jobs.find((job) => job.provider === source.provider);
  const timing: string[] = [];
  if (source.observedAt) {
    const when = relativeTime(source.observedAt, now);
    timing.push(/[前剛]$/.test(when) ? `${when}更新` : `${when} 更新`);
  }
  if (source.configured) {
    if (intervalMinutes <= 0) timing.push("只在手動更新時同步");
    else if (source.nextAttemptAt && new Date(source.nextAttemptAt).getTime() > now)
      timing.push(`下次 ${relativeTime(source.nextAttemptAt, now)}`);
    else if (!latest || !isActive(latest)) timing.push("下次即將開始");
  }
  if (!source.configured)
    return {
      label: "尚未設定",
      tone: "quiet",
      problem: "請在伺服器設定此來源的專用憑證。",
      timing,
    };
  if (latest?.status === "running")
    return { label: "同步中", tone: "pending", problem: null, timing };
  if (latest?.status === "queued")
    return latest.errorCode
      ? { label: "稍後重試", tone: "warn", problem: describeFailure(latest.errorCode), timing }
      : { label: "等待開始", tone: "pending", problem: null, timing };
  if (latest?.status === "failed")
    return {
      label: "同步失敗",
      tone: "bad",
      problem: describeFailure(latest.errorCode ?? ""),
      timing,
    };
  if (!source.observedAt) return { label: "尚未同步", tone: "quiet", problem: null, timing };
  return { label: "正常", tone: "good", problem: null, timing };
}

const severity: Record<SyncTone, number> = { bad: 4, warn: 3, pending: 2, quiet: 1, good: 0 };

/** The whole page in one line: "全部正常 · 3 分鐘前", or the source that needs a look. */
export function overallHealth(
  overview: SyncOverview,
  now: number,
): { label: string; tone: SyncTone; when: string | null } {
  const configured = overview.sources.filter((source) => source.configured);
  const latest = configured
    .map((source) => source.observedAt)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1);
  const when = latest ? relativeTime(latest, now) : null;
  if (!configured.length) return { label: "尚未設定同步來源", tone: "quiet", when: null };
  const worst = configured
    .map((source) => ({
      source,
      health: sourceHealth(source, overview.jobs, overview.intervalMinutes, now),
    }))
    .sort((a, b) => severity[b.health.tone] - severity[a.health.tone])[0]!;
  if (worst.health.tone === "good") return { label: "全部正常", tone: "good", when };
  if (worst.health.tone === "pending") return { label: worst.health.label, tone: "pending", when };
  return {
    label: `GitHub ${worst.health.label}`,
    tone: worst.health.tone,
    when,
  };
}

export type PeopleGroup = "all" | "attention" | "pending" | "member" | "other";

export const peopleGroups: { value: PeopleGroup; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "attention", label: "需處理" },
  { value: "pending", label: "邀請中" },
  { value: "member", label: "成員" },
  { value: "other", label: "其他" },
];

const groupOf: Record<GithubPerson["status"], Exclude<PeopleGroup, "all">> = {
  review: "attention",
  unfinished: "attention",
  expired: "attention",
  invited: "pending",
  waiting: "pending",
  leaving: "pending",
  member: "member",
  unmanaged: "member",
  inactive: "other",
  outside: "member",
  removed: "other",
};

export const inGroup = (person: GithubPerson, group: PeopleGroup) =>
  group === "all" || groupOf[person.status] === group;

const monthDay = new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric" });
const day = (value: string | null) => (value ? monthDay.format(new Date(value)) : "");

/** The status word, its tone and one line saying what happens next. */
export function describePerson(
  person: GithubPerson,
  mode: GithubPeople["mode"],
): { label: string; tone: SyncTone; detail: string } {
  switch (person.status) {
    case "review":
      return {
        label: "需管理員確認",
        tone: "bad",
        detail: "GitHub 上的權限不是 Keyway 建立的方式，Keyway 不會自動處理。",
      };
    case "unfinished":
      return {
        label: "結果未確認",
        tone: "warn",
        detail: "上次寫入沒有收到回應，下次同步會依 GitHub 現況核對。",
      };
    case "expired":
      return {
        label: "邀請已過期",
        tone: "warn",
        detail: `${day(person.since)} 寄出，未在 7 天內接受；下次同步會重寄。`,
      };
    case "invited":
      return {
        label: "已邀請",
        tone: "pending",
        detail: `${day(person.since)} 寄出 · ${day(person.expiresAt)} 到期`,
      };
    case "waiting":
      return mode === "membership"
        ? { label: "待邀請", tone: "pending", detail: "下次同步會寄出邀請。" }
        : { label: "未加入組織", tone: "quiet", detail: "未開啟自動邀請。" };
    case "leaving":
      return {
        label: "將移除",
        tone: "pending",
        detail: "帳號已停用或解除驗證，下次同步會撤除 Keyway 加入的資格。",
      };
    case "member":
      return {
        label: "成員",
        tone: "good",
        detail: person.teams.length ? person.teams.join("、") : "",
      };
    case "unmanaged":
      return {
        label: "成員",
        tone: "good",
        detail: "綁定前就已加入，Keyway 不會移除。",
      };
    case "inactive":
      return { label: "不同步", tone: "quiet", detail: "帳號未啟用或信箱未驗證。" };
    case "outside":
      return { label: "成員", tone: "good", detail: "沒有綁定 Keyway 帳號。" };
    case "removed":
      return {
        label: "已移除",
        tone: "quiet",
        detail: person.since ? `${day(person.since)} 撤除` : "",
      };
  }
}

export type SyncTab = "github" | "log";
const syncTabs: readonly SyncTab[] = ["github", "log"];

/** The tab named by ?tab=, GitHub when absent or unknown. */
export function parseSyncTab(search: string): SyncTab {
  const value = new URLSearchParams(search).get("tab");
  return syncTabs.find((tab) => tab === value) ?? "github";
}

/** People someone has to look at; the GitHub tab carries their count. */
export const needingAction = (people: readonly GithubPerson[]) =>
  people.filter((person) => inGroup(person, "attention")).length;

/** 同步中心's tab and its list's toolbar, in the URL (`?tab=log&status=failed`). */
export type SyncQuery = {
  tab: string;
  q: string;
  /** GitHub people. */
  group: string;
  /** 紀錄. */
  status: string;
};
export const syncQueryDefaults: SyncQuery = {
  tab: "github",
  q: "",
  group: "all",
  status: "all",
};

const words = (text: string) => text.trim().toLowerCase().split(/\s+/).filter(Boolean);
const matches = (needles: string[], ...fields: (string | null | undefined)[]) => {
  const haystack = fields.filter(Boolean).join(" ").toLowerCase();
  return needles.every((needle) => haystack.includes(needle));
};

/** GitHub people in a group, matching a search over name, login and email. */
export function filterPeople(
  people: readonly GithubPerson[],
  query: Pick<SyncQuery, "q" | "group">,
): GithubPerson[] {
  const group = peopleGroups.some((item) => item.value === query.group)
    ? (query.group as PeopleGroup)
    : "all";
  const needles = words(query.q);
  return people.filter(
    (person) =>
      inGroup(person, group) &&
      matches(needles, person.login, person.account?.displayName, person.account?.email),
  );
}

/** Sync runs in a state. */
export function filterJobs(jobs: readonly SyncJob[], query: Pick<SyncQuery, "status">): SyncJob[] {
  return jobs.filter(
    (job) =>
      query.status === "all" ||
      (query.status === "active" ? isActive(job) : job.status === query.status),
  );
}
