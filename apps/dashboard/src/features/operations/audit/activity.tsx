import { ClipboardList } from "lucide-react";
import type { AuditFilters } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import {
  DataTable,
  DataTableGroup,
  DataTableRow,
  type DataTableColumn,
} from "@/components/data-table";
import { PageState } from "@/components/loading";
import { EmptyState } from "@/components/page-layout";
import { TableSkeleton } from "@/components/skeletons";
import { useCursorList } from "@/hooks/use-cursor-list";
import { formatClock, formatDate } from "@/lib/format-date";
import { auditActionLabel } from "@/lib/audit-labels";
import { AppLink } from "@/lib/navigate";
import { auditQueryList } from "../audit-list";
import { actorText, auditTargetHref, auditTargetText, OutcomeBadge } from "./present";
import { auditHref, type AuditQuery } from "./query";
import { groupByDay } from "./days";

/**
 * A resource's 活動 tab: its audit events newest first, grouped by day, in words, older ones
 * loading as the end nears, and a link to the full log with the same filter.
 *
 * - `filters`: what the API should match (an account's `subject`, a resource's `targetId`).
 * - `link`: the same filter as 稽核紀錄's URL state, for 「在稽核紀錄查看」.
 * - `hideTarget`: the rows are all about this one resource, so the target column says nothing.
 */
export function AuditActivity({
  filters,
  link,
  hideTarget = false,
  selfId,
  empty = "還沒有活動紀錄。",
}: {
  filters: AuditFilters;
  link: Partial<AuditQuery>;
  hideTarget?: boolean;
  /** An account's own page: events about it read 「此帳號」, not its id. */
  selfId?: string;
  empty?: string;
}) {
  const list = useCursorList(auditQueryList(filters), { retainPrevious: true });
  const events = list.items;
  const columns: DataTableColumn[] = [
    { key: "time", label: "時間", width: "4.5rem" },
    { key: "action", label: "動作", width: "minmax(0,1.3fr)", wrap: true },
    { key: "actor", label: "操作者", width: "minmax(0,1fr)", wrap: true },
    ...(hideTarget
      ? []
      : [{ key: "target", label: "對象", width: "minmax(0,1.2fr)", wrap: true, muted: true }]),
    { key: "outcome", label: "結果", width: "6rem" },
  ];
  const self = (event: AuditEvent) => selfId !== undefined && event.targetId === selfId;
  const targetOf = (event: AuditEvent) => {
    if (self(event)) return "此帳號";
    const href = auditTargetHref(event);
    return href ? (
      <AppLink href={href} className="hover:text-foreground hover:underline">
        {auditTargetText(event)}
      </AppLink>
    ) : (
      auditTargetText(event)
    );
  };
  return (
    <>
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<TableSkeleton rows={4} />}
      >
        {events.length === 0 ? (
          <EmptyState icon={<ClipboardList />} title={empty} />
        ) : (
          <DataTable label="活動紀錄" columns={columns}>
            {groupByDay(events, new Date()).map((day) => (
              <DataTableGroup key={day.key} label={day.label}>
                {day.items.map((event) => (
                  <div key={event.id} role="none">
                    <DataTableRow
                      cells={{
                        time: (
                          <time
                            dateTime={event.createdAt}
                            title={formatDate(event.createdAt)}
                            className="tabular-nums"
                          >
                            {formatClock(event.createdAt)}
                          </time>
                        ),
                        action: auditActionLabel(event.action),
                        actor: actorText(event),
                        ...(hideTarget ? {} : { target: targetOf(event) }),
                        outcome: <OutcomeBadge outcome={event.outcome} />,
                      }}
                      compact={{
                        title: auditActionLabel(event.action),
                        subtitle: hideTarget
                          ? actorText(event)
                          : `${actorText(event)} · ${self(event) ? "此帳號" : auditTargetText(event)}`,
                        trailing: formatClock(event.createdAt),
                        trailingDetail: <OutcomeBadge outcome={event.outcome} />,
                      }}
                    />
                  </div>
                ))}
              </DataTableGroup>
            ))}
          </DataTable>
        )}
      </PageState>
      {list.status === "ready" && (
        <>
          <AutoLoadRow
            className="mt-3"
            hasMore={list.hasMore}
            status={list.more}
            count={events.length}
            onLoad={list.loadMore}
            onRetry={list.retryMore}
            errorText="無法載入較早的紀錄，請再試一次。"
          />
          {events.length > 0 && (
            <p className="mt-4 text-[13px]">
              <AppLink
                href={auditHref(link)}
                className="font-medium text-link underline-offset-4 hover:underline"
              >
                在稽核紀錄查看
              </AppLink>
            </p>
          )}
        </>
      )}
    </>
  );
}
