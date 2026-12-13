import { NavAddButton } from "@/ui/nav-actions";
import { LOCATION_CHANGED, PATH_CHANGED } from "@/app/routes";
import { KeyRound, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { Crumb } from "@/components/breadcrumbs";
import { ListToolbar } from "@/components/list-toolbar";
import { EmptyState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { Section } from "@/ui/list";
import { Group } from "@/components/settings-page";
import { TabIntro } from "@/components/tab-intro";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import {
  apiTokenEnded,
  getApiTokens,
  type ApiTokenList,
  type CreatedApiToken,
} from "@/features/api-tokens/client";
import {
  ApiTokenRow,
  ApiTokenView,
  ChooseKindView,
  CreatedApiTokenView,
  NewApiTokenView,
} from "@/features/api-tokens/views";
import { getTokens, type AccessTokenList, type CreatedToken, type TokenScope } from "./client";
import {
  ended,
  filterTokens,
  isNarrowed,
  normalizeTokenQuery,
  tokenQueryDefaults,
  type TokenQuery,
} from "./filter";
import { CreatedView, NewTokenView } from "./new-token";
import { TokenView, type TokenPage } from "./token-detail";
import { TokenRow } from "./token-rows";

type View =
  | { name: "overview" }
  /** 新增 on the person's own page: which kind. */
  | { name: "choose" }
  /** A route access token (a service token for administrators). */
  | { name: "new" }
  | { name: "created" }
  | { name: "rotated"; id: string }
  | { name: "token"; id: string; page: TokenPage }
  | { name: "new-api" }
  | { name: "created-api" }
  | { name: "api"; id: string }
  | { name: "rotated-api"; id: string };

/** The URL scheme of one scope's pages; module-level, so `useNestedPages` gets stable functions. */
function router(base: string) {
  const own = base === "/security/tokens";
  const uuid = /^[0-9a-f-]{36}$/;
  const parse = (pathname: string): View => {
    const parts = pathname.slice(base.length).split("/").filter(Boolean);
    if (parts[0] === "new") {
      if (own && parts[1] === "api")
        return parts[2] === "done" ? { name: "created-api" } : { name: "new-api" };
      if (own && parts[1] === "route") return { name: "new" };
      if (parts[1] === "done") return { name: "created" };
      return own ? { name: "choose" } : { name: "new" };
    }
    if (parts[0] === "a" && parts[1] && uuid.test(parts[1]))
      return own && parts[2] === "new"
        ? { name: "rotated-api", id: parts[1] }
        : { name: "api", id: parts[1] };
    if (parts[0] === "t" && parts[1] && uuid.test(parts[1]))
      return parts[2] === "new"
        ? { name: "rotated", id: parts[1] }
        : {
            name: "token",
            id: parts[1],
            page: parts[2] === "activity" ? "activity" : "overview",
          };
    return { name: "overview" };
  };
  const toPath = (view: View): string => {
    switch (view.name) {
      case "overview":
        return base;
      case "choose":
        return `${base}/new`;
      case "new":
        return own ? `${base}/new/route` : `${base}/new`;
      case "rotated":
        return `${base}/t/${view.id}/new`;
      case "created":
        return `${base}/new/done`;
      case "new-api":
        return `${base}/new/api`;
      case "created-api":
        return `${base}/new/api/done`;
      case "api":
        return `${base}/a/${view.id}`;
      case "rotated-api":
        return `${base}/a/${view.id}/new`;
      case "token":
        return `${base}/t/${view.id}${view.page === "activity" ? "/activity" : ""}`;
    }
  };
  return { parse, toPath };
}
const routers = { me: router("/security/tokens"), admin: router("/admin/tokens") };

/** Where the list sits: 我的工作區 › 帳號安全 › 權杖, or 管理主控台 › 權杖. */
const listCrumbs: Record<TokenScope, Crumb[]> = {
  me: [
    { label: "我的工作區", href: "/" },
    { label: "帳號安全", href: "/security" },
    { label: "權杖", href: "/security/tokens" },
  ],
  admin: [
    { label: "管理主控台", href: "/admin" },
    { label: "權杖", href: "/admin/tokens" },
  ],
};

/**
 * 權杖: two kinds, kept apart. API 權杖 call the Keyway API as their owner (scoped); 路由存取權杖
 * pass an app's gateway (personal, or service tokens for administrators). The person's own page
 * (`me`, a tab of 帳號安全) or everyone's (`admin`): the list in groups, 新增 (which kind → fill
 * in → review → the one-time secret → the new token) and one page per token.
 */
/**
 * Tokens are used from scripts, outside this browser: the list and each token's page re-read
 * every 30 s while visible, and on returning to the window, so 最後使用 catches up.
 */
const TOKENS_REFRESH_MS = 30_000;

function TokensPage({ scope }: { scope: TokenScope }) {
  const { parse, toPath } = routers[scope];
  const { view, go, replace, back } = useNestedPages(parse, toPath);
  const [resource, reload] = useResource(
    (signal) => getTokens(scope, signal),
    ["access-tokens", scope],
    true,
    true,
    TOKENS_REFRESH_MS,
  );
  const [apiResource, reloadApi] = useResource(
    (signal) => getApiTokens(scope, signal),
    ["api-tokens", scope],
    true,
    true,
    TOKENS_REFRESH_MS,
  );
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [createdApi, setCreatedApi] = useState<CreatedApiToken | null>(null);
  // A history traversal may leave this section mounted. Never retain a revealed secret
  // for a subsequent visit to the same URL.
  useEffect(() => {
    if (!created && !createdApi) return;
    const path = toPath(view);
    const clear = () => {
      if (window.location.pathname === path) return;
      setCreated(null);
      setCreatedApi(null);
    };
    const events = ["popstate", LOCATION_CHANGED, PATH_CHANGED];
    for (const event of events) window.addEventListener(event, clear);
    return () => {
      for (const event of events) window.removeEventListener(event, clear);
    };
  }, [view, created, createdApi, toPath]);
  const admin = scope === "admin";
  // The list crumb goes back through history when we came from it.
  const crumbs = (...levels: Crumb[]): Crumb[] => {
    const list = listCrumbs[scope];
    return [
      ...list.slice(0, -1),
      { ...list.at(-1)!, onNavigate: () => back({ name: "overview" }) },
      ...levels,
    ];
  };

  if (resource.status !== "ready" || apiResource.status !== "ready") {
    const pending = resource.status !== "ready" ? resource : apiResource;
    const state = (
      <PageState
        status={pending.status}
        message={pending.status === "error" ? pending.message : undefined}
        onRetry={() => {
          reload();
          reloadApi();
        }}
        skeleton={<ListSkeleton rows={3} />}
      />
    );
    return admin ? (
      <>
        <PageHeader breadcrumbs={listCrumbs.admin} title="權杖" />
        {state}
      </>
    ) : (
      state
    );
  }
  const data = resource.value;
  const apiData = apiResource.value;
  const token = view.name === "token" ? data.items.find((item) => item.id === view.id) : undefined;
  const apiToken =
    view.name === "api" || view.name === "rotated-api"
      ? apiData.items.find((item) => item.id === view.id)
      : undefined;
  const here = (label: string) => ({ label, href: toPath(view) });
  let content: React.ReactNode;
  if (view.name === "choose")
    content = (
      <ChooseKindView
        crumbs={crumbs(here("新增權杖"))}
        canRoute={data.routes.length > 0}
        apiHref={toPath({ name: "new-api" })}
        routeHref={toPath({ name: "new" })}
        onApi={() => go({ name: "new-api" })}
        onRoute={() => go({ name: "new" })}
      />
    );
  else if (view.name === "new-api")
    content = (
      <NewApiTokenView
        list={apiData}
        crumbs={crumbs(here("新 API 權杖"))}
        onCreated={(result) => {
          setCreatedApi(result);
          reloadApi();
          replace({ name: "created-api" });
        }}
      />
    );
  else if (view.name === "created-api" || view.name === "rotated-api")
    content =
      createdApi && (view.name === "created-api" || createdApi.item.id === view.id) ? (
        <CreatedApiTokenView
          created={createdApi}
          rotated={view.name === "rotated-api"}
          crumbs={crumbs(here(view.name === "rotated-api" ? "已換新權杖" : "權杖已建立"))}
          done={() => replace({ name: "api", id: createdApi.item.id })}
        />
      ) : (
        <Gone
          crumbs={crumbs(here("權杖已建立"))}
          text="權杖只在建立時顯示一次"
          back={() => replace({ name: "overview" })}
        />
      );
  else if (view.name === "api")
    content = apiToken ? (
      <ApiTokenView
        scope={scope}
        token={apiToken}
        list={apiData.scopes}
        crumbs={crumbs({ label: apiToken.name, href: toPath(view) })}
        onRotated={(result) => {
          setCreatedApi(result);
          replace({ name: "rotated-api", id: result.item.id });
        }}
        onRevoked={() => replace({ name: "api", id: apiToken.id })}
        reload={reloadApi}
      />
    ) : (
      <Gone
        crumbs={crumbs(here("找不到"))}
        text="找不到這個權杖"
        back={() => replace({ name: "overview" })}
      />
    );
  else if (view.name === "new")
    content = (
      <NewTokenView
        scope={scope}
        data={data}
        crumbs={crumbs(here(admin ? "建立服務權杖" : "建立路由存取權杖"))}
        onCreated={(result) => {
          setCreated(result);
          reload();
          replace({ name: "created" });
        }}
      />
    );
  else if (view.name === "created" || view.name === "rotated")
    content =
      created && (view.name === "created" || created.item.id === view.id) ? (
        <CreatedView
          created={created}
          rotated={view.name === "rotated"}
          crumbs={crumbs(here(view.name === "rotated" ? "已輪替權杖" : "權杖已建立"))}
          done={() => replace({ name: "token", id: created.item.id, page: "overview" })}
        />
      ) : (
        <Gone
          crumbs={crumbs(here("權杖已建立"))}
          text="權杖只在建立時顯示一次"
          back={() => replace({ name: "overview" })}
        />
      );
  else if (view.name === "token")
    content = token ? (
      <TokenView
        scope={scope}
        token={token}
        page={view.page}
        crumbs={crumbs({ label: token.name, href: toPath({ ...view, page: "overview" }) })}
        pageHref={(page) => toPath({ ...view, page })}
        onPage={(page) => replace({ ...view, page })}
        onRotated={(result) => {
          setCreated(result);
          replace({ name: "rotated", id: result.item.id });
        }}
        onRevoked={() => replace({ ...view, page: "overview" })}
        reload={reload}
      />
    ) : (
      <Gone
        crumbs={crumbs(here("找不到"))}
        text="找不到這個權杖"
        back={() => replace({ name: "overview" })}
      />
    );
  else
    content = (
      <TokenList
        scope={scope}
        data={data}
        apiData={apiData}
        refreshing={resource.refreshing || apiResource.refreshing}
        reload={() => {
          reload();
          reloadApi();
        }}
        open={(id) => go({ name: "token", id, page: "overview" })}
        openApi={(id) => go({ name: "api", id })}
        create={() => go({ name: admin ? "new" : "choose" })}
        href={(id) => toPath({ name: "token", id, page: "overview" })}
        apiHref={(id) => toPath({ name: "api", id })}
      />
    );
  // A token's two tabs share one key: switching keeps its header and tabs, with no slide.
  const viewKey = view.name === "token" ? `token/${view.id}` : toPath(view);
  const depth =
    view.name === "overview"
      ? 0
      : view.name === "created" ||
          view.name === "created-api" ||
          view.name === "new-api" ||
          view.name === "rotated" ||
          view.name === "rotated-api" ||
          (view.name === "new" && !admin)
        ? 2
        : 1;
  return (
    <ViewTransition viewKey={viewKey} depth={depth}>
      {content}
    </ViewTransition>
  );
}

export const MyTokensPage = () => <TokensPage scope="me" />;
export const AdminTokensPage = () => <TokensPage scope="admin" />;

function Gone({ crumbs, text, back }: { crumbs: Crumb[]; text: string; back: () => void }) {
  return (
    <>
      <PageHeader breadcrumbs={crumbs} title="權杖" />
      <EmptyState
        title={text}
        action={
          <Button variant="outline" className="rounded-full" onClick={back}>
            回到權杖
          </Button>
        }
      />
    </>
  );
}

/** Shown with search, filters and sort once a list is longer than a glance. */
const TOOLBAR_FROM = 6;

function TokenList({
  scope,
  data,
  apiData,
  refreshing,
  reload,
  open,
  openApi,
  create,
  href,
  apiHref,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  apiData: ApiTokenList;
  refreshing: boolean;
  reload: () => void;
  open: (id: string) => void;
  openApi: (id: string) => void;
  create: () => void;
  href: (id: string) => string;
  apiHref: (id: string) => string;
}) {
  const admin = scope === "admin";
  const [raw, setQuery] = useListQuery(tokenQueryDefaults);
  const query = normalizeTokenQuery(raw);
  // Rows rise in once, on the first view; filters show them at once.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 600);
    return () => window.clearTimeout(timer);
  }, []);
  const shown = filterTokens(data.items, query);
  const live = shown.filter((item) => !ended(item));
  const gone = shown.filter((item) => ended(item));
  const needle = query.q.trim().toLowerCase();
  const apiShown = apiData.items
    .filter(
      (item) =>
        !needle ||
        item.name.toLowerCase().includes(needle) ||
        item.prefix.toLowerCase().includes(needle) ||
        (admin && item.owner.displayName.toLowerCase().includes(needle)),
    )
    .filter((item) =>
      query.state === "ended"
        ? apiTokenEnded(item)
        : query.state === "active" || query.state === "attention"
          ? !apiTokenEnded(item)
          : true,
    );
  const apiLive = apiShown.filter((item) => !apiTokenEnded(item));
  const apiGone = apiShown.filter((item) => apiTokenEnded(item));
  const total = data.items.length + apiData.items.length;
  // Administrators create service tokens only (never someone's API token).
  const canCreate = !admin || data.routes.length > 0;
  const createButton = admin ? (
    <NavAddButton label="新增服務權杖" disabled={!canCreate} onClick={create} />
  ) : (
    <Button className="rounded-full" onClick={create}>
      <Plus />
      建立權杖
    </Button>
  );
  const intro = admin ? (
    <PageHeader
      breadcrumbs={listCrumbs.admin}
      title="權杖"
      info="所有人的 API 權杖、路由存取權杖與服務權杖。可以撤銷，但看不到權杖內容。"
      refreshing={refreshing}
      actions={createButton}
    />
  ) : (
    // With nothing yet, the empty state's button is the one way in.
    <TabIntro actions={total > 0 && createButton}>
      API 權杖讓腳本呼叫 Keyway API；路由存取權杖讓程式通過應用的登入保護。
    </TabIntro>
  );
  const rows = (items: typeof shown) =>
    items.map((item, index) => (
      <TokenRow
        key={item.id}
        token={item}
        admin={admin}
        href={href(item.id)}
        onOpen={() => open(item.id)}
        index={index}
        appear={!settled}
      />
    ));
  const apiRows = (items: typeof apiShown) =>
    items.map((item, index) => (
      <ApiTokenRow
        key={item.id}
        token={item}
        list={apiData.scopes}
        admin={admin}
        href={apiHref(item.id)}
        onOpen={() => openApi(item.id)}
        index={index}
        appear={!settled}
      />
    ));
  return (
    <>
      {intro}
      {admin && !data.routes.length && (
        <Notice className="mb-6">還沒有應用開放權杖，暫時無法建立服務權杖。</Notice>
      )}
      {total >= TOOLBAR_FROM && (
        <ListToolbar
          search={{
            value: query.q,
            onChange: (q) => setQuery({ q }),
            placeholder: admin ? "搜尋名稱、擁有者或應用" : "搜尋名稱或應用",
          }}
          filters={[
            {
              label: "狀態",
              value: query.state,
              onChange: (state) => setQuery({ state: state as TokenQuery["state"] }),
              options: [
                { value: "all", label: "全部" },
                { value: "active", label: "使用中" },
                { value: "attention", label: "需要留意" },
                { value: "ended", label: "已失效" },
              ],
            },
          ]}
          sort={{
            value: query.sort,
            onChange: (sort) => setQuery({ sort: sort as TokenQuery["sort"] }),
            options: [
              { value: "created", label: "最新建立" },
              { value: "used", label: "最近使用" },
              { value: "name", label: "名稱" },
            ],
          }}
          trailing={<RefreshButton onClick={reload} refreshing={refreshing} />}
        />
      )}
      {total === 0 ? (
        <EmptyState
          icon={<KeyRound />}
          title="還沒有權杖"
          info={
            admin
              ? "成員建立的權杖與服務權杖會列在這裡。"
              : "建立 API 權杖讓腳本呼叫 Keyway API，或建立路由存取權杖讓工具呼叫應用。"
          }
          action={canCreate && createButton}
        />
      ) : shown.length + apiShown.length === 0 ? (
        <EmptyState
          title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的權杖"}
          action={
            isNarrowed(query) && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", state: "all" })}
              >
                清除篩選
              </Button>
            )
          }
        />
      ) : (
        <>
          {apiLive.length > 0 && (
            <Group
              title={`API 權杖 · ${apiLive.length}`}
              info="以擁有者的身分呼叫 Keyway API，只能做建立時勾選的事，沒有管理員權限。"
            >
              <Section label="使用中的 API 權杖">{apiRows(apiLive)}</Section>
            </Group>
          )}
          {live.length > 0 && (
            <Group
              title={`路由存取權杖 · ${live.length}`}
              info="通過應用的登入保護；每個權杖只能呼叫它列出的應用。"
            >
              <Section label="使用中的路由存取權杖">{rows(live)}</Section>
            </Group>
          )}
          {apiGone.length + gone.length > 0 && (
            <Group title={`已失效 · ${apiGone.length + gone.length}`}>
              <Section label="已失效的權杖">
                {apiRows(apiGone)}
                {rows(gone)}
              </Section>
            </Group>
          )}
        </>
      )}
    </>
  );
}
