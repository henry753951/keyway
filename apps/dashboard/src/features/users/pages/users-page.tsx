import { ReservedPrefixes } from "../components/reserved-prefixes";
import { DeletionFollowUps } from "../components/delete-user";
import { PasskeyIcon } from "@/components/passkey-icon";
import { Plus, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import type { UserListItem } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { FilterMenu } from "@/components/filter-menu";
import { ListToolbar } from "@/components/list-toolbar";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { EmptyState, NavButton, PageHeader, RefreshButton } from "@/components/page-layout";
import { Chip } from "@/components/resource-list";
import { ResourceRow, rowsClass } from "@/components/rows";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { VirtualList } from "@/components/virtual-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import { queryClient } from "@/lib/query-client";
import { roleChoices, roleText } from "@/lib/roles";
import { NewUserView } from "../components/new-user";
import { UserScreen, type UserNav } from "../components/user-screen";
import { statusLabel, statusTone } from "../components/user-views";
import {
  isUserQueryNarrowed,
  normalizeUserQuery,
  userList,
  userQueryDefaults,
  type UserQuery,
} from "../lib/user-list";
import { useUserPages, viewDepth, viewPath, type View } from "../lib/views";

const root: Crumb = { label: "管理主控台", href: "/admin" };

/** 成員: the account list, one page per account with tabs, and a stepped 新增成員. */
export function UsersPage({
  currentUserId,
  onMeChanged,
}: {
  currentUserId: string;
  onMeChanged: () => Promise<void>;
}) {
  const { view, go, replace, back } = useUserPages();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin"] });
  const product: Crumb = {
    label: "成員",
    href: "/admin/users",
    onNavigate: () => back({ name: "list" }),
  };
  const nav: UserNav = {
    go,
    replace,
    back,
    crumbs: (levels) => [root, product, ...levels],
  };
  let content: React.ReactNode;
  if (view.name === "user" || view.name === "section")
    content = (
      <UserScreen
        key={view.id}
        id={view.id}
        tab={view.name === "user" ? view.tab : "overview"}
        section={view.name === "section" ? view.section : undefined}
        currentUserId={currentUserId}
        nav={nav}
        onChanged={refresh}
        onMeChanged={onMeChanged}
      />
    );
  else if (view.name === "new")
    content = (
      <>
        <PageHeader
          breadcrumbs={nav.crumbs([{ label: "新增成員", href: "" }])}
          title="新增成員"
          description="建立後寄出啟用通知。"
        />
        <NewUserView
          onCreated={(user) => {
            refresh();
            replace({ name: "user", id: user.id, tab: "overview" });
          }}
        />
      </>
    );
  else content = <UserList go={go} />;
  // One key per account: its tabs keep the header mounted; a change is a page one level down.
  const viewKey =
    view.name === "user"
      ? `user/${view.id}`
      : view.name === "section"
        ? `user/${view.id}/${view.section}`
        : viewPath(view);
  return (
    <ViewTransition viewKey={viewKey} depth={viewDepth(view)}>
      {content}
    </ViewTransition>
  );
}

/** The search box updates the URL after a short pause, so typing does not refetch per key. */
function useDebounced(value: string, delay = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

const roleOptions = roleChoices.map((role) => ({ value: role.key, label: role.label }));

/** Find accounts by name, state, role or passkey; more load as the end of the list nears. */
function UserList({ go }: { go: (view: View) => void }) {
  const [raw, setQuery] = useListQuery(userQueryDefaults);
  const query = normalizeUserQuery(raw);
  const [text, setText] = useState(query.q);
  const typed = useDebounced(text);
  useEffect(() => {
    if (typed !== query.q) setQuery({ q: typed });
    // Only the settled text writes the URL; a back press that changes `q` resets the box below.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);
  useEffect(() => setText(query.q), [query.q]);
  const list = useCursorList(userList(query), { retainPrevious: true });
  const memory = useScrollMemory(`users:${JSON.stringify(query)}`);
  const users = list.items;
  const total = list.pages?.[0]?.total;
  const narrowed = isUserQueryNarrowed(query);

  return (
    <>
      <PageHeader
        breadcrumbs={[root, { label: "成員", href: "/admin/users" }]}
        title="成員"
        description={
          total === undefined
            ? "所有帳號、角色與登入方式。"
            : narrowed
              ? `符合條件的帳號 ${total} 個。`
              : `共 ${total} 個帳號。`
        }
        refreshing={list.status === "ready" && list.refreshing}
        actions={
          <NavButton strong={false} onClick={() => go({ name: "new" })}>
            新增
          </NavButton>
        }
      />
      <ListToolbar
        search={{ value: text, onChange: setText, placeholder: "搜尋姓名、帳號或 Email" }}
        filters={[
          {
            label: "狀態",
            value: query.status,
            onChange: (status) => setQuery({ status: status as UserQuery["status"] }),
            options: [
              { value: "all", label: "全部" },
              { value: "ACTIVE", label: "啟用" },
              { value: "PENDING", label: "待啟用" },
              { value: "DISABLED", label: "停用" },
            ],
          },
          {
            label: "Passkey",
            value: query.passkey,
            onChange: (passkey) => setQuery({ passkey: passkey as UserQuery["passkey"] }),
            options: [
              { value: "all", label: "Passkey 不限" },
              { value: "yes", label: "有 Passkey" },
              { value: "no", label: "沒有 Passkey" },
            ],
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as UserQuery["sort"] }),
          options: [
            { value: "newest", label: "最新建立" },
            { value: "oldest", label: "最早建立" },
            { value: "name", label: "名稱" },
          ],
        }}
        trailing={
          <span className="flex items-center gap-1">
            <FilterMenu
              label="角色"
              allLabel="所有角色"
              value={query.role === "all" ? "" : query.role}
              options={roleOptions}
              onChange={(role) => setQuery({ role: role || "all" })}
            />
            <span className="hidden sm:inline-flex">
              <RefreshButton onClick={list.reload} refreshing={list.refreshing} />
            </span>
          </span>
        }
      />
      <DeletionFollowUps />
      <ReservedPrefixes />
      {list.status !== "ready" ? (
        <PageState
          status={list.status}
          message={list.message}
          onRetry={list.reload}
          skeleton={<ListSkeleton rows={3} />}
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<UsersRound />}
          title={narrowed ? "沒有符合的帳號" : "還沒有帳號"}
          description={
            narrowed ? "換個關鍵字、狀態或角色看看。" : "新增成員後，對方會收到啟用通知。"
          }
          action={
            narrowed ? (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => {
                  setText("");
                  setQuery({ q: "", status: "all", role: "all", passkey: "all" });
                }}
              >
                清除篩選
              </Button>
            ) : (
              <Button className="rounded-full" onClick={() => go({ name: "new" })}>
                <Plus aria-hidden />
                新增成員
              </Button>
            )
          }
        />
      ) : (
        <div aria-busy={list.refreshing}>
          <VirtualList
            items={users}
            getKey={(user) => user.id}
            estimateSize={69}
            label={`帳號，已載入 ${users.length} 筆`}
            complete={!list.hasMore}
            handle={memory.handle}
            initialSizes={memory.initialSizes}
            className={rowsClass}
            itemClassName="min-w-0"
            renderItem={(user) => <UserRow user={user} go={go} />}
          />
          <AutoLoadRow
            className="mt-3"
            hasMore={list.hasMore}
            status={list.more}
            count={users.length}
            onLoad={list.loadMore}
            onRetry={list.retryMore}
            errorText="無法載入更多帳號，請再試一次。"
          />
          <output aria-live="polite" className="sr-only">
            {list.more === "loading" ? "正在載入更多帳號…" : `已載入 ${users.length} 筆`}
          </output>
        </div>
      )}
    </>
  );
}

function UserRow({ user, go }: { user: UserListItem; go: (view: View) => void }) {
  const view: View = { name: "user", id: user.id, tab: "overview" };
  return (
    <ResourceRow
      as="div"
      href={viewPath(view)}
      onNavigate={() => go(view)}
      muted={user.status === "DISABLED"}
      leading={<InitialAvatar name={user.displayName} className="size-10" />}
      title={user.displayName}
      trailing={
        <>
          {user.status !== "ACTIVE" && (
            <StatusBadge label={statusLabel[user.status]} tone={statusTone[user.status]} />
          )}
          {user.roles.includes("admin") && <Chip label="管理員" tone="info" />}
          {user.status === "ACTIVE" && user.passkeys === 0 && (
            <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground">
              <PasskeyIcon className="size-3.5" aria-hidden />
              無 Passkey
            </span>
          )}
        </>
      }
      meta={`@${user.username} · ${roleText(user.roles.filter((role) => role !== "admin")) || "—"}`}
    />
  );
}
