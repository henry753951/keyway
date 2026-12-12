import { useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { useMemo, useState } from "react";
import { getUser } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import {
  DataTable,
  DataTableGroup,
  DataTableHeading,
  DataTableRow,
  DataTableVirtualRows,
  type DataTableColumn,
} from "@/components/data-table";
import { FilterChip, FilterMenu, FilterMenuItem } from "@/components/filter-menu";
import { PageState } from "@/components/loading";
import { EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/skeletons";
import { VIRTUAL_FROM } from "@/components/virtual-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import {
  auditActionGroups,
  auditActionLabel,
  auditTargetLabel,
  auditTargetTypes,
} from "@/lib/audit-labels";
import { formatClock, formatDate } from "@/lib/format-date";
import { AppLink } from "@/lib/navigate";
import { auditQueryList } from "../audit-list";
import { ActorPicker } from "../audit/actor-picker";
import { groupByDay } from "../audit/days";
import {
  ActionText,
  actorText,
  auditTargetHref,
  auditTargetText,
  OutcomeBadge,
} from "../audit/present";
import {
  auditFiltersFor,
  auditQueryDefaults,
  auditRanges,
  isAuditNarrowed,
  normalizeAuditQuery,
  type AuditQuery,
} from "../audit/query";

const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "稽核紀錄", href: "/admin/audit" },
];

/** One column per field; the phone form (under 672 px) reads the same cells in two lines. */
const columns: DataTableColumn[] = [
  { key: "time", label: "時間", width: "4.5rem" },
  { key: "actor", label: "操作者", width: "minmax(0,1fr)", wrap: true },
  { key: "action", label: "動作", width: "minmax(0,1.3fr)", wrap: true },
  { key: "target", label: "對象", width: "minmax(0,1.2fr)", wrap: true, muted: true },
  { key: "outcome", label: "結果", width: "6rem" },
];

type Item =
  | { kind: "day"; key: string; label: string }
  | { kind: "event"; key: string; event: AuditEvent; ruled: boolean };

/** The days and their events as one flat list, for the virtualised table. */
function flatten(rows: readonly AuditEvent[], now: Date): Item[] {
  return groupByDay(rows, now).flatMap((day) => [
    { kind: "day" as const, key: `day:${day.key}`, label: day.label },
    ...day.items.map((event, index) => ({
      kind: "event" as const,
      key: event.id,
      event,
      ruled: index > 0,
    })),
  ]);
}

/**
 * 稽核紀錄: every audit event newest first, as a table, filtered by who, what, which kind of
 * resource and when; the filters live in the URL. Older pages load as the end nears. A long list
 * is virtualised: only the rows near the viewport are drawn.
 */
export function AuditPage() {
  const [raw, setQuery] = useListQuery(auditQueryDefaults);
  const query = normalizeAuditQuery(raw);
  // Relative ranges count from when the page opened, so the view keeps one cache entry.
  const [openedAt] = useState(Date.now);
  const filters = auditFiltersFor(query, openedAt);
  const list = useCursorList(auditQueryList(filters), { retainPrevious: true });
  const memory = useScrollMemory(`audit:${JSON.stringify(filters)}`);
  const rows = list.items;
  const narrowed = isAuditNarrowed(query);
  const virtual = rows.length >= VIRTUAL_FROM;
  const days = useMemo(() => groupByDay(rows, new Date(openedAt)), [rows, openedAt]);
  const flat = useMemo(
    () => (virtual ? flatten(rows, new Date(openedAt)) : []),
    [rows, virtual, openedAt],
  );
  const filterByActor = (actor: string) => setQuery({ actor });

  const eventRow = (event: AuditEvent) => {
    const target = auditTargetHref(event);
    return (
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
          actor: event.actorId ? (
            <button
              type="button"
              onClick={() => filterByActor(event.actorId!)}
              title="只看這個人的紀錄"
              className="text-left hover:underline focus-visible:underline focus-visible:outline-none"
            >
              {actorText(event)}
            </button>
          ) : (
            <span className="text-muted-foreground">{actorText(event)}</span>
          ),
          action: <ActionText action={event.action} />,
          target: (
            <>
              {auditTargetLabel(event.targetType)}
              {event.targetId &&
                (target ? (
                  <AppLink
                    href={target}
                    className="mt-0.5 block font-mono text-[12px] text-foreground/80 hover:underline"
                  >
                    {event.targetId.slice(0, 8)}
                  </AppLink>
                ) : (
                  <span className="mt-0.5 block font-mono text-[12px]">
                    {event.targetId.slice(0, 8)}
                  </span>
                ))}
            </>
          ),
          outcome: <OutcomeBadge outcome={event.outcome} />,
        }}
        compact={{
          title: auditActionLabel(event.action),
          subtitle: (
            <>
              {actorText(event)} · {auditTargetText(event)}
            </>
          ),
          trailing: formatClock(event.createdAt),
          trailingDetail: <OutcomeBadge outcome={event.outcome} />,
        }}
      />
    );
  };

  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title="稽核紀錄"
        description="登入、帳號、應用與資料的每一次變更，誰在什麼時候做了什麼。"
        refreshing={list.status === "ready" && list.refreshing}
      />
      <AuditFilterBar
        query={query}
        onChange={setQuery}
        trailing={<RefreshButton onClick={list.reload} refreshing={list.refreshing} />}
      />
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<TableSkeleton rows={6} />}
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardList />}
            title={narrowed ? "沒有符合的紀錄" : "沒有稽核紀錄"}
            description={
              narrowed ? "換個操作者、動作或時間範圍看看。" : "登入與管理操作會記錄在這裡。"
            }
            action={
              narrowed && (
                <Button
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => setQuery(auditQueryDefaults)}
                >
                  清除篩選
                </Button>
              )
            }
          />
        ) : (
          <>
            <DataTable
              label="稽核事件"
              columns={columns}
              stickyTop="var(--sticky-top)"
              busy={list.refreshing}
            >
              {virtual ? (
                <DataTableVirtualRows
                  items={flat}
                  getKey={(item) => item.key}
                  estimateSize={(item) => (item.kind === "day" ? 36 : 61)}
                  ruled={(item) => item.kind === "event" && item.ruled}
                  renderItem={(item) =>
                    item.kind === "day" ? (
                      <DataTableHeading label={item.label} />
                    ) : (
                      eventRow(item.event)
                    )
                  }
                  handle={memory.handle}
                  initialSizes={memory.initialSizes}
                />
              ) : (
                days.map((day) => (
                  <DataTableGroup key={day.key} label={day.label}>
                    {day.items.map((event) => (
                      <div key={event.id} role="none">
                        {eventRow(event)}
                      </div>
                    ))}
                  </DataTableGroup>
                ))
              )}
            </DataTable>
            <AutoLoadRow
              className="mt-3"
              hasMore={list.hasMore}
              status={list.more}
              count={rows.length}
              onLoad={list.loadMore}
              onRetry={list.retryMore}
              errorText="無法載入較早的紀錄，請再試一次。"
            />
            <output aria-live="polite" className="sr-only">
              {list.more === "loading" ? "正在載入較早的紀錄…" : `已載入 ${rows.length} 筆`}
            </output>
          </>
        )}
      </PageState>
    </>
  );
}

/** The person behind an id in a filter chip; the id's start until the name arrives. */
function useAccountName(id: string): string {
  const account = useQuery({
    queryKey: ["admin", "user", id],
    queryFn: ({ signal }) => getUser(id, signal),
    enabled: id.length === 36,
    staleTime: 60_000,
  });
  return account.data?.displayName ?? `帳號 ${id.slice(0, 8)}`;
}

function AuditFilterBar({
  query,
  onChange,
  trailing,
}: {
  query: AuditQuery;
  onChange: (patch: Partial<AuditQuery>) => void;
  trailing?: React.ReactNode;
}) {
  const [picking, setPicking] = useState(false);
  const actorName = useAccountName(query.actor === "system" ? "" : query.actor);
  const subjectName = useAccountName(query.subject);
  const actorOptions = [
    { value: "system", label: "系統" },
    ...(query.actor && query.actor !== "system" ? [{ value: query.actor, label: actorName }] : []),
  ];
  return (
    <div className="mb-4 grid gap-3">
      <div className="rail -mx-4 flex items-center gap-2 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        <FilterMenu
          label="操作者"
          allLabel="所有人"
          value={query.actor}
          options={actorOptions}
          onChange={(actor) => onChange({ actor })}
          extra={<FilterMenuItem onSelect={() => setPicking(true)}>選擇成員…</FilterMenuItem>}
        />
        <FilterMenu
          label="動作"
          allLabel="所有動作"
          value={query.action}
          options={auditActionGroups}
          onChange={(action) => onChange({ action })}
        />
        <FilterMenu
          label="對象類型"
          allLabel="所有類型"
          value={query.type}
          options={auditTargetTypes}
          onChange={(type) => onChange({ type })}
        />
        <FilterMenu
          label="時間"
          allLabel="所有時間"
          value={query.range === "all" ? "" : query.range}
          options={auditRanges.filter((item) => item.value !== "all").map((item) => ({ ...item }))}
          onChange={(range) => onChange({ range: range || "all", from: "", to: "" })}
        />
        {query.subject && (
          <FilterChip label={`與 ${subjectName} 有關`} onClear={() => onChange({ subject: "" })} />
        )}
        {query.target && (
          <FilterChip
            label={`對象 ${query.target.slice(0, 8)}`}
            onClear={() => onChange({ target: "" })}
          />
        )}
        {isAuditNarrowed(query) && (
          <button
            type="button"
            onClick={() => onChange(auditQueryDefaults)}
            className="h-9 shrink-0 rounded-full px-3 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            清除篩選
          </button>
        )}
        {trailing && <span className="ml-auto shrink-0">{trailing}</span>}
      </div>
      {query.range === "custom" && (
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <label className="inline-flex items-center gap-2">
            從
            <input
              type="date"
              value={query.from}
              max={query.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
              className="h-9 rounded-full bg-muted/70 px-3 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>
          <label className="inline-flex items-center gap-2">
            到
            <input
              type="date"
              value={query.to}
              min={query.from || undefined}
              onChange={(event) => onChange({ to: event.target.value })}
              className="h-9 rounded-full bg-muted/70 px-3 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>
        </div>
      )}
      <ActorPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(actor) => {
          setPicking(false);
          onChange({ actor });
        }}
      />
    </div>
  );
}
