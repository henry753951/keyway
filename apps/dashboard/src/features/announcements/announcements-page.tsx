import { NavAddButton } from "@/ui/nav-actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Ellipsis, Megaphone, Plus, Settings2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { ListToolbar } from "@/components/list-toolbar";
import { PageState, useContentSwap, useRememberedCount } from "@/components/loading";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { ListSkeleton } from "@/components/skeletons";
import { Pane, PaneEmpty, PANES_QUERY, paneBar, SplitPanes } from "@/components/split-panes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ViewTransition } from "@/components/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useNow } from "@/hooks/use-now";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { inboxKey, unreadKey } from "../notifications/notification-bell";
import { AnnouncementDetail } from "./announcement-detail";
import { AnnouncementList } from "./announcement-list";
import {
  announcementKeys,
  createAnnouncement,
  getAnnouncement,
  getAnnouncementOptions,
  getAnnouncements,
  markAllAnnouncementsRead,
  markAnnouncementRead,
  updateAnnouncement,
} from "./client";
import { tourAnchors } from "@/features/tours/catalog";
import { tourSucceeded } from "@/features/tours/store";
import { ComposeView } from "./compose";
import type { AnnouncementSummary } from "./client";
import { announcementError, categories, filterAnnouncements, listQueryDefaults } from "./meta";

/** /announcements, /announcements/new, /announcements/a/<id>, /announcements/a/<id>/edit. */
type View =
  | { name: "list" }
  | { name: "new" }
  | { name: "item"; id: string }
  | { name: "edit"; id: string };
const uuid = /^[0-9a-f-]{36}$/;
export function parseView(pathname: string): View {
  const parts = pathname.slice("/announcements".length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "a" && parts[1] && uuid.test(parts[1]))
    return parts[2] === "edit" ? { name: "edit", id: parts[1] } : { name: "item", id: parts[1] };
  return { name: "list" };
}
export function viewPath(view: View): string {
  switch (view.name) {
    case "new":
      return "/announcements/new";
    case "item":
      return `/announcements/a/${view.id}`;
    case "edit":
      return `/announcements/a/${view.id}/edit`;
    default:
      return "/announcements";
  }
}

const root: Crumb = { label: "我的工作區", href: "/" };

/**
 * 公告: everyone's announcements for this person, pinned first and then newest. A row opens the
 * reader: its own page below 1024 px, beside the list from 1024 px. 新增 posts one (members and admins). Opening one marks it read; 全部標為已讀 clears the
 * sidebar badge.
 */
export function AnnouncementsPage({ me, navigate }: { me: Me; navigate: (path: string) => void }) {
  const queryClient = useQueryClient();
  const desktop = useMediaQuery(PANES_QUERY);
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const [query, setQuery] = useListQuery(listQueryDefaults);
  const status = query.status === "expired" ? "expired" : "current";
  const now = useNow(60_000);
  const readerBody = useRef<HTMLDivElement>(null);
  const canPost = me.roles.includes("member") || me.roles.includes("admin");
  const [list, reload] = useResource(
    (signal) => getAnnouncements(status, signal),
    announcementKeys.list(status),
    true,
    false,
    120_000,
  );
  const rows = useRememberedCount(
    `announcements/${status}`,
    list.status === "ready" ? list.value.items.length : undefined,
    5,
  );
  const openId = view.name === "item" || view.name === "edit" ? view.id : undefined;
  const detail = useQuery({
    queryKey: announcementKeys.detail(openId ?? ""),
    queryFn: ({ signal }) => getAnnouncement(openId!, signal),
    enabled: Boolean(openId),
    retry: false,
  });
  const options = useQuery({
    queryKey: announcementKeys.options,
    queryFn: ({ signal }) => getAnnouncementOptions(signal),
    enabled: canPost && (view.name === "new" || view.name === "edit"),
    staleTime: 60_000,
  });

  // Opening one marks it read (once it loaded, so a 404 marks nothing).
  const opened = view.name === "item" ? detail.data : undefined;
  useEffect(() => {
    if (!opened || opened.read) return;
    void markAnnouncementRead(opened.id).then(refresh, () => undefined);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- refresh only invalidates queries
  }, [opened, queryClient]);

  // Reading a post also reads its notification, so the bell's count goes with it.
  function refresh() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: announcementKeys.all }),
      queryClient.invalidateQueries({ queryKey: unreadKey }),
      queryClient.invalidateQueries({ queryKey: inboxKey }),
    ]);
  }
  // Beside the list, moving from one post to the next replaces the entry: back leaves 公告's
  // reading, not each post read on the way.
  const open = (item: AnnouncementSummary) =>
    desktop && view.name === "item"
      ? replace({ name: "item", id: item.id })
      : go({ name: "item", id: item.id });
  // The reader pane starts at the top of each post.
  useEffect(() => {
    readerBody.current?.scrollTo({ top: 0 });
  }, [openId]);
  const listCrumb: Crumb = {
    label: "公告",
    href: "/announcements",
    onNavigate: () => back({ name: "list" }),
  };

  async function readAll() {
    try {
      const marked = await markAllAnnouncementsRead();
      toast.success(marked ? `已將 ${marked} 則標為已讀` : "沒有未讀公告");
      await refresh();
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法標為已讀。"));
    }
  }

  // ── Compose and edit: their own pages at every width ──
  // Compose's loading frame and the editor are different components: the shared timing holds a
  // placeholder that appeared its minimum and fades the editor in over it.
  const composing = view.name === "new" || view.name === "edit";
  const composeReady = Boolean(options.data && (view.name === "new" || detail.data));
  const composeFailed = !canPost || options.isError || (view.name === "edit" && detail.isError);
  const composeSwap = useContentSwap(composing && !composeReady && !composeFailed);
  if (view.name === "new" || view.name === "edit") {
    const editing = view.name === "edit" ? detail.data : undefined;
    const composeCrumbs: Crumb[] = [
      root,
      listCrumb,
      ...(view.name === "edit"
        ? [
            {
              label: editing?.title ?? "公告",
              href: viewPath({ name: "item", id: view.id }),
              onNavigate: () => back({ name: "item", id: view.id }),
            },
            { label: "編輯", href: viewPath(view) },
          ]
        : [{ label: "新增公告", href: viewPath(view) }]),
    ];
    const blocked = composeFailed;
    return (
      // 編輯 is one level below its post; 新增 below the list.
      <ViewTransition viewKey={view.name} depth={view.name === "edit" ? 2 : 1}>
        {options.data && (view.name === "new" || editing) && !composeSwap.hold ? (
          <div className={composeSwap.fade}>
            <ComposeView
              key={editing?.id ?? "new"}
              options={options.data}
              editing={editing}
              crumbs={composeCrumbs}
              onPost={async (input) => {
                const created = await createAnnouncement(input);
                tourSucceeded("announce.post");
                toast.success(
                  input.forceEmail
                    ? "已發佈，可在公告中查看寄件進度"
                    : created.recipients
                      ? `已發佈給 ${created.recipients} 人`
                      : "已發佈",
                );
                await refresh();
                replace({ name: "item", id: created.id });
              }}
              onSave={async (patch) => {
                if (view.name !== "edit") return;
                await updateAnnouncement(view.id, patch);
                toast.success("已儲存");
                await refresh();
                back({ name: "item", id: view.id });
              }}
            />
          </div>
        ) : blocked ? (
          <>
            <PageHeader
              breadcrumbs={composeCrumbs}
              title={view.name === "edit" ? "編輯公告" : "新增公告"}
            />
            <EmptyState
              icon={<Megaphone />}
              title={canPost ? "暫時無法開啟，請稍後再試。" : "你的帳號還不能發佈公告"}
            />
          </>
        ) : (
          <PageHeader
            breadcrumbs={composeCrumbs}
            title={view.name === "edit" ? "編輯公告" : "新增公告"}
          />
        )}
      </ViewTransition>
    );
  }

  const itemCrumbs = (title: string, id: string): Crumb[] => [
    root,
    listCrumb,
    { label: title, href: viewPath({ name: "item", id }) },
  ];
  // Loading and ready are one reader: its body is one PageState, so a placeholder that appeared
  // keeps its minimum and the post fades in over it.
  const reader = (pane: boolean): ReactNode =>
    detail.data ? (
      <AnnouncementDetail
        item={detail.data}
        pane={pane}
        now={now}
        crumbs={itemCrumbs(detail.data.title, detail.data.id)}
        onEdit={() => go({ name: "edit", id: detail.data.id })}
        onDeleted={() => {
          void refresh();
          replace({ name: "list" });
        }}
      />
    ) : detail.isError ? (
      <>
        {!pane && <PageHeader breadcrumbs={itemCrumbs("找不到", openId ?? "")} title="公告" />}
        <EmptyState
          icon={<Megaphone />}
          title="找不到這則公告"
          info="可能已刪除，或不是給你的。"
          action={
            <Button variant="ghost" className="rounded-full" onClick={() => back({ name: "list" })}>
              回到公告
            </Button>
          }
        />
      </>
    ) : (
      <PageState status="loading" skeleton={<ListSkeleton rows={3} />} />
    );

  // ── Phones and tablets: the reader is its own page ──
  if (view.name === "item" && !desktop)
    return (
      <ViewTransition viewKey={`item/${view.id}`} depth={1}>
        {reader(false)}
      </ViewTransition>
    );

  // ── List ──
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const items = list.status === "ready" ? filterAnnouncements(list.value.items, query) : [];
  const unread = list.status === "ready" ? list.value.unread : 0;
  const narrowed = words.length > 0 || query.category !== "all";

  const actions = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="公告選項"
          className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
        >
          <Ellipsis className="size-5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem disabled={unread === 0} onSelect={() => void readAll()}>
            <CheckCheck aria-hidden />
            全部標為已讀
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => navigate("/account/notifications")}>
            <Settings2 aria-hidden />
            通知設定
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canPost && (
        <NavAddButton
          label="新增公告"
          tour={tourAnchors.announceNew}
          onClick={() => go({ name: "new" })}
        />
      )}
    </>
  );
  const header = (
    <PageHeader
      layout={desktop ? "pane" : "page"}
      breadcrumbs={[root, { label: "公告", href: "/announcements" }]}
      title="公告"
      info="成員與管理員發給大家的更新、新功能與維護時間。"
      refreshing={list.status === "ready" && list.refreshing}
      actions={actions}
    />
  );
  const toolbar = (
    <ListToolbar
      placement={desktop ? "bar" : "page"}
      search={{ value: query.q, onChange: (q) => setQuery({ q }), placeholder: "搜尋公告" }}
      filters={[
        {
          label: "範圍",
          value: status,
          onChange: (next) => setQuery({ status: next }),
          options: [
            { value: "current", label: "目前" },
            { value: "expired", label: "已下架" },
          ],
        },
        {
          label: "類別",
          value: query.category,
          onChange: (category) => setQuery({ category }),
          options: [
            { value: "all", label: "所有類別" },
            ...categories.map(({ value, label }) => ({ value, label })),
          ],
        },
      ]}
    />
  );
  const listBody = (
    <PageState
      status={list.status}
      message={list.status === "error" ? list.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton rows={rows} />}
    >
      {list.status !== "ready" ? null : items.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={<Megaphone />}
            title={words.length ? `找不到「${query.q.trim()}」` : "這個類別沒有公告"}
            action={
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", category: "all" })}
              >
                清除篩選
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Megaphone />}
            title={status === "expired" ? "沒有已下架的公告" : "目前沒有公告"}
            action={
              canPost && status === "current" ? (
                <Button
                  data-tour={tourAnchors.announceNew}
                  className="rounded-full"
                  onClick={() => go({ name: "new" })}
                >
                  <Plus aria-hidden />
                  新增公告
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <AnnouncementList
          items={items}
          now={now}
          selectedId={desktop ? openId : undefined}
          wide={desktop}
          onOpen={open}
        />
      )}
    </PageState>
  );

  // ── From 1024 px: 公告 | the open post; only the panes scroll (docs/UI-PATTERNS §4a) ──
  // The panes are fixed: the page fades in instead of moving.
  if (desktop)
    return (
      <ViewTransition viewKey="panes" depth={0} viewportFixed>
        <SplitPanes columns="grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
          <Pane aria-label="公告" bar={header} subBar={toolbar}>
            <div className="px-2 py-3">{listBody}</div>
          </Pane>
          <Pane aria-label="閱讀" bodyRef={readerBody}>
            {/* Every post rises in place, the first one too: the empty reader is a view of the
                same stage. */}
            <ViewTransition
              viewKey={view.name === "item" ? `item/${view.id}` : "none"}
              depth={0}
              fill
            >
              {view.name === "item" ? (
                reader(true)
              ) : (
                <div className="flex flex-1 flex-col">
                  <div className={paneBar} aria-hidden />
                  <div className="grid min-h-0 flex-1">
                    <PaneEmpty icon={<Megaphone />} title="選擇一則公告" />
                  </div>
                </div>
              )}
            </ViewTransition>
          </Pane>
        </SplitPanes>
      </ViewTransition>
    );

  return (
    <ViewTransition viewKey="list" depth={0}>
      {header}
      {toolbar}
      {listBody}
    </ViewTransition>
  );
}
