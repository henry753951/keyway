import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, BellOff, CheckCheck, Settings2, Archive } from "lucide-react";
import { useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup } from "@/components/inset-group";
import { ListToolbar } from "@/components/list-toolbar";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { SwipeRow } from "@/ui/swipe-row";
import { Button } from "@/components/ui/button";
import { useCursorList, type CursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  clearRead,
  archiveNotifications,
  restoreNotifications,
  getInbox,
  getReadCount,
  markAllRead,
  markRead,
  type Category,
  type Inbox,
  type InboxItem,
} from "./client";
import { inboxKey, unreadKey } from "./notification-bell";
import { followLink } from "./push";

type Filter = "all" | Category;

const filters: { value: Filter; label: string; admin?: boolean }[] = [
  { value: "all", label: "所有類別" },
  { value: "account", label: "帳號與權限" },
  { value: "security", label: "安全" },
  { value: "membership", label: "成員與應用" },
  { value: "announcements", label: "公告" },
  // Administrator category: the server never sends it to members.
  { value: "system", label: "背景工作", admin: true },
];

/** The toolbar state in the URL (`?category=system&read=unread&q=同步`). */
type InboxQuery = { q: string; category: string; read: string };
const inboxQueryDefaults: InboxQuery = { q: "", category: "all", read: "all" };

function inboxList(
  filter: Filter,
  unreadOnly: boolean,
  archived: boolean,
): CursorList<Inbox, InboxItem> {
  const category = filter === "all" ? undefined : filter;
  return {
    queryKey: [...inboxKey, archived, filter, unreadOnly ? "unread" : "all"],
    fetchPage: (cursor, signal) =>
      getInbox({ category, before: cursor, unreadOnly, archived }, signal),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}

/** "3 分鐘前", "昨天 14:05" style times; older ones as a short date. */
function when(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`;
  return formatShortDate(iso);
}

const UNDO_MS = 5_000;

/**
 * The signed-in person's notifications, newest first. Opening one marks it read. Archiving one
 * hides it at once and archives it when the undo toast closes; 封存已讀 confirms first with
 * the number that will go.
 */
export function InboxPage({ me, navigate }: { me: Me; navigate: (path: string) => void }) {
  const queryClient = useQueryClient();
  const isAdmin = me.roles.includes("admin");
  const [query, setQuery] = useListQuery(inboxQueryDefaults);
  const shownFilters = filters.filter((option) => !option.admin || isAdmin);
  // Unknown values in a shared URL fall back to the defaults instead of hiding everything.
  const filter: Filter =
    shownFilters.find((option) => option.value === query.category)?.value ?? "all";
  const archived = query.read === "archived";
  const unreadOnly = query.read === "unread";
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const [now] = useState(() => Date.now());
  const [marking, setMarking] = useState(false);
  // Switching filters keeps the previous rows until the new ones arrive: no loading frame.
  const list = useCursorList(inboxList(filter, unreadOnly, archived));
  const unread = list.pages?.[0]?.unread ?? 0;
  // Rows archived in this view, hidden while their undo toast is open (and until refreshed).
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [clearing, setClearing] = useState<{ count: number } | null>(null);
  const [clearBusy, setClearBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const loaded = list.status === "ready" ? list.items.filter((item) => !hidden.has(item.id)) : [];
  const hasRead = loaded.some((item) => item.readAt);
  // Search covers what has loaded; older pages keep loading as the list is scrolled.
  const visible = loaded.filter((item) => {
    const text = `${item.title} ${item.body}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const narrowed = words.length > 0 || filter !== "all" || unreadOnly;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const show = (id: string, shown: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (shown) next.delete(id);
      else next.add(id);
      return next;
    });

  function remove(item: InboxItem, index: number) {
    // Keep keyboard focus in the list: the next row's delete button, or the previous one.
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-delete]");
    const focusNext = buttons?.[index + 1] ?? buttons?.[index - 1];
    if (archived) {
      return restoreNotifications([item.id])
        .then(() => refresh())
        .catch(() => {
          toast.error("無法還原通知。");
        });
    }
    show(item.id, false);
    focusNext?.focus();
    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      archiveNotifications([item.id]).then(
        async () => {
          await refresh();
          show(item.id, true);
        },
        (failure: unknown) => {
          show(item.id, true);
          toast.error(errorMessage(failure, "通知沒有封存，請稍後再試。"));
        },
      );
    };
    toast("已封存通知", {
      description: item.title,
      duration: UNDO_MS,
      action: {
        label: "復原",
        onClick: () => {
          settled = true;
          show(item.id, true);
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    });
  }

  async function askClear() {
    try {
      const count = await getReadCount(filter === "all" ? undefined : filter);
      setClearing({ count });
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法封存已讀通知。"));
    }
  }

  async function confirmClear() {
    setClearBusy(true);
    try {
      const archived = await clearRead(filter === "all" ? undefined : filter);
      setClearing(null);
      toast.success(archived ? `已封存 ${archived} 則已讀通知` : "沒有已讀通知需要封存");
      await refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法封存已讀通知。"));
    } finally {
      setClearBusy(false);
    }
  }

  function open(event: MouseEvent<HTMLAnchorElement>, item: InboxItem) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      if (!item.readAt) void markRead([item.id]).then(refresh, () => undefined);
      return;
    }
    event.preventDefault();
    if (!item.readAt) void markRead([item.id]).then(refresh, () => undefined);
    followLink(item.url, navigate);
  }

  async function readAll() {
    setMarking(true);
    try {
      await markAllRead(filter === "all" ? undefined : filter);
      queryClient.setQueryData(unreadKey, 0);
      await refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法標為已讀。"));
    } finally {
      setMarking(false);
    }
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "我的工作區", href: "/" },
          { label: "通知", href: "/notifications" },
        ]}
        title={archived ? "已封存" : "通知"}
        description="帳號、安全與權限的變更，保留 30 天。"
        refreshing={list.status === "ready" && list.refreshing}
        actions={
          <>
            {!archived && hasRead && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full"
                onClick={() => void askClear()}
              >
                <Archive />
                封存已讀
              </Button>
            )}
            {!archived && unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full"
                disabled={marking}
                onClick={() => void readAll()}
              >
                <CheckCheck />
                全部標為已讀
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              aria-label="通知設定"
              onClick={() => navigate("/account/notifications")}
            >
              <Settings2 />
            </Button>
          </>
        }
      />
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋通知標題或內容",
        }}
        filters={[
          {
            label: "已讀狀態",
            value: archived ? "archived" : unreadOnly ? "unread" : "all",
            onChange: (read) => setQuery({ read }),
            options: [
              { value: "all", label: "全部" },
              { value: "unread", label: "未讀" },
              { value: "archived", label: "已封存" },
            ],
          },
          {
            label: "通知類別",
            value: filter,
            onChange: (category) => setQuery({ category }),
            options: shownFilters,
          },
        ]}
      />
      {list.status !== "ready" ? (
        <PageState
          status={list.status}
          message={list.message}
          onRetry={list.reload}
          skeleton={<ListSkeleton rows={4} />}
        />
      ) : visible.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={<BellOff />}
            title={
              words.length > 0
                ? `找不到「${query.q.trim()}」`
                : unreadOnly
                  ? "沒有未讀通知"
                  : "這個類別沒有通知"
            }
            description={
              words.length > 0 && list.hasMore
                ? "只搜尋已載入的通知；往下捲動會載入更早的。"
                : undefined
            }
            action={
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", category: "all", read: "all" })}
              >
                清除篩選
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<BellOff />}
            title="目前沒有通知"
            description="帳號、安全與權限的變更會出現在這裡，保留 30 天。"
          />
        )
      ) : (
        <div ref={listRef}>
          <InsetGroup label="通知">
            {visible.map((item, index) => (
              <SwipeRow
                key={item.id}
                name={`通知：${item.title}`}
                primary={
                  archived
                    ? { label: "還原", icon: ArchiveRestore, tone: "primary" }
                    : { label: "封存", icon: Archive, tone: "primary" }
                }
                inset={16}
                onDelete={() => remove(item, index)}
              >
                <a
                  href={item.url}
                  aria-label={`${item.readAt ? "" : "未讀："}${item.title}。${item.body}`}
                  onClick={(event) => open(event, item)}
                  className="flex min-w-0 flex-1 gap-3 py-3 pr-1 pl-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-[7px] size-2 shrink-0 rounded-full",
                      item.readAt ? "bg-transparent" : "bg-primary",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-3">
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-[15px]",
                          item.readAt ? "font-normal" : "font-semibold",
                        )}
                      >
                        {item.title}
                      </span>
                      <time
                        dateTime={item.createdAt}
                        className="shrink-0 text-xs text-muted-foreground tabular-nums"
                      >
                        {when(item.createdAt, now)}
                      </time>
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[13.5px] [overflow-wrap:anywhere] text-muted-foreground">
                      {item.body}
                    </span>
                  </span>
                </a>
              </SwipeRow>
            ))}
          </InsetGroup>
        </div>
      )}
      {list.status === "ready" && (
        <AutoLoadRow
          hasMore={list.hasMore}
          status={list.more}
          count={list.items.length}
          onLoad={list.loadMore}
          onRetry={list.retryMore}
        />
      )}
      <ConfirmDialog
        open={clearing !== null}
        onOpenChange={(open) => !open && setClearing(null)}
        title={clearing?.count ? `封存 ${clearing.count} 則已讀通知？` : "沒有已讀通知需要封存"}
        description={
          filter === "all"
            ? "所有類別的已讀通知都會封存，未讀通知保留。可從「已封存」還原。"
            : `只封存「${filters.find((option) => option.value === filter)?.label}」的已讀通知，未讀通知保留。可從「已封存」還原。`
        }
        confirmLabel={clearing?.count ? "封存" : "好"}

        busy={clearBusy}
        onConfirm={() => (clearing?.count ? void confirmClear() : setClearing(null))}
      />
    </>
  );
}
