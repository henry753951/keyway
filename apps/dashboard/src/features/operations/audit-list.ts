import { getAudit, type AuditFilters } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import type { CursorList } from "@/hooks/use-cursor-list";

const PAGE = 50;

/**
 * Audit events newest first, optionally filtered. The API returns one row beyond the page to
 * say more exist; the last shown row is the cursor for the next page.
 */
export function auditQueryList(filters: AuditFilters = {}): CursorList<AuditEvent[], AuditEvent> {
  const applied = Object.fromEntries(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ) as AuditFilters;
  return {
    queryKey: Object.keys(applied).length ? ["admin", "audit", applied] : ["admin", "audit"],
    fetchPage: (cursor, signal) => getAudit(cursor, signal, applied),
    nextCursor: (page) => (page.length > PAGE ? page[PAGE - 1]!.id : null),
    items: (page) => page.slice(0, PAGE),
  };
}

/** Every event, unfiltered (稽核紀錄's first view and 管理總覽). */
export const auditList = auditQueryList();
