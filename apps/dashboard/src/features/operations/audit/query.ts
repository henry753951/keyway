import type { AuditFilters } from "@/api/client";
import { auditActionGroups, auditTargetTypes } from "@/lib/audit-labels";

/**
 * 稽核紀錄's filters in the URL (`?actor=…&action=auth&type=user&range=7d`), so a filtered view
 * can be shared and survives back. `subject` (an account's own events) and `target` (one
 * resource) come from 活動 tabs' 「在稽核紀錄查看」 links.
 */
export type AuditQuery = {
  /** An account id, `system`, or empty for everyone. */
  actor: string;
  /** An area prefix from auditActionGroups, or empty. */
  action: string;
  /** A target type from auditTargetTypes, or empty. */
  type: string;
  /** all · 24h · 7d · 30d · custom (from/to). */
  range: string;
  /** Custom range, local dates `YYYY-MM-DD`, both inclusive. */
  from: string;
  to: string;
  subject: string;
  target: string;
};

export const auditQueryDefaults: AuditQuery = {
  actor: "",
  action: "",
  type: "",
  range: "all",
  from: "",
  to: "",
  subject: "",
  target: "",
};

export const auditRanges = [
  { value: "all", label: "所有時間" },
  { value: "24h", label: "最近 24 小時" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
  { value: "custom", label: "自訂日期" },
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR = 3_600_000;
const rangeHours: Record<string, number> = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

/** Unknown values in a shared URL fall back to no filter instead of an error or empty list. */
export function normalizeAuditQuery(query: AuditQuery): AuditQuery {
  const range = auditRanges.some((item) => item.value === query.range) ? query.range : "all";
  return {
    actor: query.actor === "system" || UUID.test(query.actor) ? query.actor : "",
    action: auditActionGroups.some((group) => group.value === query.action) ? query.action : "",
    type: auditTargetTypes.some((item) => item.value === query.type) ? query.type : "",
    range,
    from: range === "custom" && DATE.test(query.from) ? query.from : "",
    to: range === "custom" && DATE.test(query.to) ? query.to : "",
    subject: UUID.test(query.subject) ? query.subject : "",
    target: query.target.length <= 200 ? query.target : "",
  };
}

/** Local midnight of a `YYYY-MM-DD` date, plus `days`. */
function localDay(date: string, days = 0): Date {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day + days);
}

/**
 * The API filters for a URL state. Relative ranges start at the hour `now` falls in, so the
 * same view keeps the same query (and cache) while it stays open.
 */
export function auditFiltersFor(query: AuditQuery, now = Date.now()): AuditFilters {
  const filters: AuditFilters = {};
  if (query.actor) filters.actor = query.actor;
  if (query.action) filters.action = query.action;
  if (query.type) filters.targetType = query.type;
  if (query.subject) filters.subject = query.subject;
  if (query.target) filters.targetId = query.target;
  const hours = rangeHours[query.range];
  if (hours) filters.from = new Date(Math.floor(now / HOUR) * HOUR - hours * HOUR).toISOString();
  if (query.range === "custom") {
    if (query.from) filters.from = localDay(query.from).toISOString();
    // The end date is inclusive: up to the next local midnight.
    if (query.to) filters.to = localDay(query.to, 1).toISOString();
  }
  return filters;
}

/** Whether anything narrows the list, for 「清除篩選」 and the empty-result copy. */
export const isAuditNarrowed = (query: AuditQuery) =>
  Object.entries(query).some(
    ([key, value]) => value !== auditQueryDefaults[key as keyof AuditQuery],
  );

/** A link to 稽核紀錄 with some filters set (the 活動 tabs' 「在稽核紀錄查看」). */
export function auditHref(query: Partial<AuditQuery>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/admin/audit?${text}` : "/admin/audit";
}
