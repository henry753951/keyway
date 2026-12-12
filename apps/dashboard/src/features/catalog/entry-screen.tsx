import {
  ExternalsPage,
  GuestPage,
  GuestsPage,
  PatternsPage,
  RequestsPage,
  SignInSettingsPage,
} from "@/features/app-routes/components/externals-pages";
import type { IconPresetInput } from "@/api/client";
import {
  Activity,
  KeyRound,
  LayoutList,
  ListChecks,
  Network,
  RefreshCcw,
  Settings2,
} from "lucide-react";
import { AppWindow, ArrowUpRight, UsersRound } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import type { AdminApp } from "@/api/contract";
import type { CreateApplicationInput } from "@/api/client";
import type { Crumb } from "@/components/breadcrumbs";
import { InfoTip } from "@/components/info-tip";
import { InsetGroup, Row } from "@/components/inset-group";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { DRILL_IN_QUERY, SectionLayout, withIcons } from "@/components/section-layout";
import { ViewTransition } from "@/components/view-transition";
import { useMediaQuery } from "@/hooks/use-media-query";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import type { AppRoute, AppRoutesOverview } from "@/features/app-routes/client";
import { RouteHistory } from "@/features/app-routes/components/route-history";
import {
  DeleteRoute,
  RouteAccessSettings,
  RouteOverview,
  RouteSync,
  syncTone,
  useRouteStatus,
} from "@/features/app-routes/components/route-view";
import { RulesView } from "@/features/app-routes/components/rules-view";
import {
  AccessModePage,
  AccessPreviewPage,
  MembersPage,
} from "@/features/app-routes/components/access-pages";
import { ServiceTokensPage } from "@/features/app-routes/components/service-tokens-page";
import type { AppChanges } from "@/features/applications/components/app-shared";
import { roleText } from "@/features/applications/components/app-shared";
import {
  AppSectionView,
  sectionInfo,
  sectionTitle,
} from "@/features/applications/components/app-section-view";
import { NewAppView, type RouteSsoDraft } from "@/features/applications/components/new-app-view";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { DeleteApp } from "./delete-app";
import { EntryActivity } from "./entry-activity";
import { AppOwner } from "./app-owner";
import { AppOverview, AppRoutesTab, EntrySettings, NasNotice } from "./entry-tabs";
import { hostOf, kindLabel, kindOf } from "./model";
import { RouteSso } from "./route-sso";
import {
  accessParent,
  catalogDepth,
  entryView,
  tabOfView,
  type AccessPage,
  type CatalogView,
  type EntryTab,
} from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

/** The route behind a route entry, or why it is not at hand yet. */
export type RouteState =
  | { status: "ready"; data: AppRoutesOverview; route: AppRoute }
  | { status: "loading" | "error"; message?: string; retry: () => void };

/** How an entry's pages move: push a page, swap a tab, go back to a parent, and their URLs. */
export type EntryNav = {
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  replace: (view: CatalogView) => void;
  back: (view: CatalogView) => void;
  /** Breadcrumbs: context › list › …the levels given. */
  crumbs: (levels: Crumb[]) => Crumb[];
  /** Any dashboard path (another section). */
  navigate: (href: string) => void;
};

const tabLabels: Record<EntryTab, string> = {
  overview: "概覽",
  sso: "登入設定",
  routes: "自架服務",
  rules: "規則",
  access: "存取",
  sync: "同步",
  activity: "活動",
  settings: "設定",
};

/**
 * The tabs of an entry: a route has 概覽 · 規則 · 存取 · 同步 · 活動 · 設定; an app 概覽 ·
 * 登入設定 (OIDC/SAML and NAS) · 自架服務 · 存取 · 活動 (管理主控台, from the audit log) · 設定.
 */
export function tabsOf(app: AdminApp, console: boolean): EntryTab[] {
  const kind = kindOf(app);
  if (kind === "route") return ["overview", "rules", "access", "sync", "activity", "settings"];
  return [
    "overview",
    ...(kind === "sso" || kind === "nas" ? (["sso"] as const) : []),
    ...(kind === "nas" ? [] : (["routes"] as const)),
    "access",
    ...(console ? (["activity"] as const) : []),
    "settings",
  ];
}

/** A page below a tab: its own heading (the entry's name stays the page title). */
function PaneHeading({ title, info }: { title: string; info?: ReactNode }) {
  return (
    <h2 className="mb-4 text-lg font-semibold tracking-tight">
      {title}
      {info && <InfoTip label={title}>{info}</InfoTip>}
    </h2>
  );
}

function RouteStatus({ data, route }: { data: AppRoutesOverview; route: AppRoute }) {
  const status = useRouteStatus(data, route);
  return route.enabled ? (
    <StatusText label={status.label} tone={syncTone(status)} />
  ) : (
    <StatusText label="已停用" tone="quiet" />
  );
}

/**
 * One entry, whichever list it was opened from: breadcrumbs, a header
 * with its state, address and 開啟, and URL tabs. The header and tabs stay mounted while a
 * tab's content, or a page below a tab, changes under them.
 */
export function EntryScreen({
  app,
  view,
  nav,
  console,
  route,
  linkedSso,
  ssoCandidates,
  categories,
  busy,
  refreshing,
  newRouteHref,
  run,
  reload,
  onSave,
  onIconUpload,
  onIconPreset,
  onIconRemove,
  onEnable,
  onDisable,
  onDeleted,
  onSsoBusyChange,
  createSso,
  createError,
}: {
  app: AdminApp;
  view: CatalogView;
  nav: EntryNav;
  /** 管理主控台 (every member's entries) or 我的工作區. */
  console: boolean;
  /** Only for route entries. */
  route: RouteState | null;
  /** A route's linked sign-in app, when the viewer manages it. */
  linkedSso: AdminApp | undefined;
  /** OIDC/SAML apps a route without one may attach. */
  ssoCandidates: AdminApp[];
  categories: string[];
  busy: boolean;
  refreshing: boolean;
  /** 新增自架服務 in this context. */
  newRouteHref: string;
  run: Run;
  reload: () => void;
  onSave: (target: AdminApp, changes: AppChanges, after?: string | null) => Promise<boolean>;
  onIconUpload: (file: File) => Promise<boolean>;
  onIconPreset: (choice: IconPresetInput) => Promise<boolean>;
  onIconRemove: () => Promise<boolean>;
  onEnable: () => Promise<boolean>;
  onDisable: () => Promise<boolean>;
  /** The entry (or its route) was deleted. */
  onDeleted: () => void;
  onSsoBusyChange: (busy: boolean) => void;
  /** Creates a sign-in app for this route and links it. */
  createSso: (input: CreateApplicationInput) => Promise<boolean>;
  createError: string;
}) {
  const wide = useMediaQuery(DRILL_IN_QUERY);
  const kind = kindOf(app);
  const isRoute = kind === "route";
  const tabs = tabsOf(app, console);
  const requested = tabOfView(view, isRoute) ?? "overview";
  const tab = tabs.includes(requested) ? requested : "overview";
  // A tab this entry does not have (an old or shared link) lands on 概覽.
  const misplaced = view.name === "item" && !tabs.includes(requested);
  useEffect(() => {
    if (misplaced) nav.replace(entryView(app.id));
  }, [misplaced, app.id, nav]);

  const at = (target: EntryTab) => entryView(app.id, target);
  const ready = route?.status === "ready" ? route : null;
  const pending = route && route.status !== "ready" && (
    <PageState
      status={route.status}
      message={route.message}
      onRetry={route.retry}
      skeleton={<ListSkeleton rows={2} />}
    />
  );
  const save = (target: AdminApp) => (changes: AppChanges, after?: string | null) =>
    onSave(target, changes, after);
  const toParent = () =>
    nav.back(
      view.name === "section" ? at(view.section === "visibility" ? "access" : "settings") : at(tab),
    );
  const missing = (text: string) => (
    <EmptyState
      icon={<AppWindow />}
      title={text}
      description="可能已解除連結，或由別人管理。"
      action={
        <Button variant="outline" className="rounded-full" onClick={() => nav.replace(at(tab))}>
          回到{tabLabels[tab]}
        </Button>
      }
    />
  );

  // The page below a tab, if any, and its title for the heading and the breadcrumbs.
  let sub: {
    title: string;
    info?: ReactNode;
    content: ReactNode;
    /** Pages between the tab and this one. */
    parents?: { title: string; view: CatalogView }[];
  } | null = null;
  const accessView = (page: AccessPage, key?: string): CatalogView => ({
    name: "access",
    id: app.id,
    page,
    ...(key ? { key } : {}),
  });
  if (view.name === "section") {
    const section = view.section === "visibility" ? "access" : view.section;
    sub = {
      title: sectionTitle(app, section),
      info: sectionInfo[section],
      content: (
        <AppSectionView
          key={`${app.id}:${view.section}`}
          admin={console}
          app={app}
          section={section}
          categories={categories}
          busy={busy}
          back={toParent}
          onSave={save(app)}
          onIconUpload={onIconUpload}
          onIconPreset={onIconPreset}
          onIconRemove={onIconRemove}
        />
      ),
    };
  } else if (view.name === "sso-edit") {
    const target = isRoute ? linkedSso : app;
    sub = {
      title: "接入設定",
      info: "只影響這個應用的登入，不會變更 NAS 帳號或檔案。",
      content: target ? (
        <SsoPage
          key={target.id}
          app={target}
          editing
          back={() => nav.back(at("sso"))}
          goEdit={() => undefined}
          onChange={reload}
          onBusyChange={onSsoBusyChange}
        />
      ) : (
        missing("這裡沒有可以管理的單一登入")
      ),
    };
  } else if (view.name === "sso-access") {
    sub = {
      title: "誰能登入",
      info: "誰看得到應用在「存取」另外設定。",
      content: linkedSso ? (
        <AppSectionView
          key={`${linkedSso.id}:sign-in`}
          admin={console}
          app={linkedSso}
          section="access"
          signInOnly
          categories={categories}
          busy={busy}
          back={() => nav.back(at("access"))}
          onSave={save(linkedSso)}
          onIconUpload={() => Promise.resolve(false)}
          onIconPreset={() => Promise.resolve(false)}
          onIconRemove={() => Promise.resolve(false)}
        />
      ) : (
        missing("這裡沒有可以管理的單一登入")
      ),
    };
  } else if (view.name === "sso-new") {
    sub = {
      title: "新增單一登入",
      info: "名稱與網址從這個自架服務帶入；建立後附加在自架服務上，入口只顯示自架服務。",
      content:
        ready && !app.ssoApplicationId ? (
          <NewAppView
            key={`${app.id}:sso`}
            kind="sso"
            categories={categories}
            customClientId={console}
            busy={busy}
            error={createError}
            back={() => nav.back(at("access"))}
            forRoute={routeDraft(app, ready.route.hostnameLabel)}
            onSubmit={createSso}
          />
        ) : (
          (pending ?? missing("這個自架服務已經有單一登入"))
        ),
    };
  } else if (view.name === "item" && view.tab === "sso" && isRoute) {
    sub = {
      title: "SSO 設定",
      info: "把這些值填入服務；只影響這個服務的登入。",
      content: linkedSso ? (
        <SsoPage
          key={linkedSso.id}
          app={linkedSso}
          editing={false}
          back={() => nav.back(at("access"))}
          goEdit={() => nav.go({ name: "sso-edit", id: app.id })}
          onChange={reload}
          onBusyChange={onSsoBusyChange}
        />
      ) : (
        missing("這裡沒有可以管理的單一登入")
      ),
    };
  }

  if (view.name === "access") {
    const page = view.page;
    const props = ready && { data: ready.data, route: ready.route, reload };
    const titles: Partial<Record<AccessPage, [string, string | undefined]>> = {
      mode: ["存取方式", "需要登入，或任何人都能開啟。"],
      members: ["帳號", "所有帳號，或只限指定角色。"],
      externals: ["外部人員", "組織以外的人用 email 收驗證碼登入。"],
      patterns: ["可以登入的信箱", "允許整個網域，或排除特定信箱。"],
      guests: ["訪客名單", undefined],
      guest: ["訪客", undefined],
      requests: ["申請", undefined],
      "sign-in": ["登入頁與期限", undefined],
      preview: ["存取預覽", "輸入信箱與路徑，看閘道會怎麼決定。"],
      tokens: ["服務權杖", undefined],
    };
    const [title, info] = titles[page] ?? ["存取", undefined];
    const body = !props ? (
      (pending ?? missing("找不到這個自架服務"))
    ) : page === "mode" ? (
      <AccessModePage key={`${app.id}:mode`} {...props} />
    ) : page === "members" ? (
      <MembersPage key={`${app.id}:members`} {...props} />
    ) : page === "preview" ? (
      <AccessPreviewPage key={`${app.id}:preview`} {...props} />
    ) : page === "tokens" ? (
      <ServiceTokensPage key={`${app.id}:tokens`} route={props.route} />
    ) : page === "externals" ? (
      <ExternalsPage
        key={`${app.id}:externals`}
        {...props}
        hrefOf={(next) => nav.hrefOf(accessView(next))}
        go={(next) => nav.go(accessView(next))}
      />
    ) : page === "patterns" ? (
      <PatternsPage key={`${app.id}:patterns`} {...props} />
    ) : page === "guests" ? (
      <GuestsPage
        key={`${app.id}:guests`}
        {...props}
        hrefOf={(grantId) => nav.hrefOf(accessView("guest", grantId))}
        go={(grantId) => nav.go(accessView("guest", grantId))}
      />
    ) : page === "guest" && view.key ? (
      <GuestPage
        key={`${app.id}:guest:${view.key}`}
        {...props}
        grantId={view.key}
        back={() => nav.back(accessView("guests"))}
      />
    ) : page === "requests" ? (
      <RequestsPage key={`${app.id}:requests`} {...props} />
    ) : page === "sign-in" ? (
      <SignInSettingsPage key={`${app.id}:sign-in`} {...props} />
    ) : (
      missing("找不到這個頁面")
    );
    // The levels between the tab and this page.
    const parents: { title: string; view: CatalogView }[] = [];
    for (let parent = accessParent(view); parent.name === "access";) {
      parents.unshift({ title: titles[parent.page]?.[0] ?? "存取", view: parent });
      parent = accessParent(parent);
    }
    sub = { title, info, content: body, parents };
  }

  let content: ReactNode;
  if (sub)
    content = (
      <>
        <PaneHeading title={sub.title} info={sub.info} />
        {sub.content}
      </>
    );
  else if (isRoute && !ready) content = pending;
  else if (isRoute && ready)
    switch (tab) {
      case "rules":
        content = <RulesView key={ready.route.id} route={ready.route} reload={reload} />;
        break;
      case "access":
        content = (
          <>
            <RouteAccessSettings
              data={ready.data}
              route={ready.route}
              reload={reload}
              settingsHref={nav.hrefOf(at("access"))}
              pageHref={(page) => nav.hrefOf(accessView(page))}
              goPage={(page) => nav.go(accessView(page))}
            />
            <RouteSso
              entryId={app.id}
              routeId={ready.route.id}
              linkedId={app.ssoApplicationId}
              linked={linkedSso}
              candidates={ssoCandidates}
              busy={busy}
              hrefOf={nav.hrefOf}
              go={nav.go}
              run={run}
              reload={reload}
            />
            <InsetGroup caption="入口顯示" info="只決定入口列表的可見性，不影響誰能開啟。">
              <Row
                icon={UsersRound}
                label="誰看得到"
                value={app.listed ? roleText(app.directoryRoles) : "不顯示"}
                href={nav.hrefOf({ name: "section", id: app.id, section: "visibility" })}
                onNavigate={() => nav.go({ name: "section", id: app.id, section: "visibility" })}
              />
            </InsetGroup>
          </>
        );
        break;
      case "sync":
        content = <RouteSync data={ready.data} route={ready.route} onDeleted={onDeleted} />;
        break;
      case "activity":
        content = <RouteHistory data={ready.data} route={ready.route} reload={reload} />;
        break;
      case "settings":
        content = (
          <EntrySettings
            owner={
              <AppOwner
                app={app}
                role={console ? "admin" : "owner"}
                reload={reload}
                onHandedOff={onDeleted}
              />
            }
            app={app}
            busy={busy}
            hrefOf={nav.hrefOf}
            go={nav.go}
            run={run}
            deletion={
              <DeleteRoute
                route={ready.route}
                linkedSso={
                  app.ssoApplicationId
                    ? { name: linkedSso?.name ?? null, manageable: Boolean(linkedSso) }
                    : null
                }
                onDeleted={onDeleted}
              />
            }
          />
        );
        break;
      default:
        content = (
          <RouteOverview
            data={ready.data}
            route={ready.route}
            reload={reload}
            onDeleted={onDeleted}
            settingsHref={nav.hrefOf(at("overview"))}
          />
        );
    }
  else
    switch (tab) {
      case "sso":
        content =
          kind === "nas" ? (
            <NasNotice console={console} />
          ) : (
            <SsoPage
              key={app.id}
              app={app}
              editing={false}
              back={() => nav.back(at("overview"))}
              goEdit={() => nav.go({ name: "sso-edit", id: app.id })}
              onChange={reload}
              onBusyChange={onSsoBusyChange}
            />
          );
        break;
      case "routes":
        content = <AppRoutesTab app={app} newRouteHref={newRouteHref} />;
        break;
      case "access":
        content = (
          <AppSectionView
            key={`${app.id}:access`}
            admin={console}
            app={app}
            section="access"
            categories={categories}
            busy={busy}
            back={() => undefined}
            onSave={save(app)}
            onIconUpload={onIconUpload}
            onIconPreset={onIconPreset}
            onIconRemove={onIconRemove}
          />
        );
        break;
      case "activity":
        content = <EntryActivity appId={app.id} />;
        break;
      case "settings":
        content = (
          <EntrySettings
            owner={
              <AppOwner
                app={app}
                role={console ? "admin" : "owner"}
                reload={reload}
                onHandedOff={onDeleted}
              />
            }
            app={app}
            busy={busy}
            hrefOf={nav.hrefOf}
            go={nav.go}
            run={run}
            deletion={<DeleteApp app={app} onDeleted={onDeleted} />}
          />
        );
        break;
      default:
        content = (
          <AppOverview
            app={app}
            console={console}
            busy={busy}
            hrefOf={nav.hrefOf}
            go={nav.replace}
            onEnable={onEnable}
            onDisable={onDisable}
          />
        );
    }

  const crumbs = nav.crumbs([
    {
      label: app.name,
      href: nav.hrefOf(at("overview")),
      onNavigate: () => nav.replace(at("overview")),
    },
    ...(tab === "overview" && !sub
      ? []
      : [
          {
            label: tabLabels[tab],
            href: sub ? nav.hrefOf(at(tab)) : "",
            onNavigate: sub ? () => nav.back(at(tab)) : undefined,
          },
        ]),
    ...(sub?.parents ?? []).map((parent) => ({
      label: parent.title,
      href: nav.hrefOf(parent.view),
      onNavigate: () => nav.back(parent.view),
    })),
    ...(sub ? [{ label: sub.title, href: "" }] : []),
  ]);

  // Phones: a page below a tab is its own screen, titled by itself, with the tab as its back link.
  if (!wide && sub)
    return (
      <ViewTransition
        viewKey={`sub/${view.name}${view.name === "access" ? `/${view.page}` : ""}`}
        depth={catalogDepth(view)}
      >
        <PageHeader breadcrumbs={crumbs} title={sub.title} description={sub.info} />
        {sub.content}
      </ViewTransition>
    );

  return (
    <>
      <SectionLayout
        label={`${app.name} 的頁面`}
        value={tab}
        onSelect={(value) => nav.replace(at(value))}
        pages={withIcons(
          tabs.map((value) => ({
            value,
            label: tabLabels[value],
            href: nav.hrefOf(at(value)),
          })),
          {
            overview: LayoutList,
            sso: KeyRound,
            routes: Network,
            rules: ListChecks,
            access: UsersRound,
            sync: RefreshCcw,
            activity: Activity,
            settings: Settings2,
          },
          LayoutList,
        )}
        title={app.name}
        crumbs={nav.crumbs([
          {
            label: app.name,
            href: nav.hrefOf(at("overview")),
            onNavigate: () => nav.replace(at("overview")),
          },
        ])}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            breadcrumbs={crumbs}
            title={app.name}
            refreshing={refreshing}
            resourceId={{ value: app.slug, label: "識別碼" }}
            status={
              isRoute ? (
                ready ? (
                  <RouteStatus data={ready.data} route={ready.route} />
                ) : undefined
              ) : (
                <StatusText
                  label={!app.enabled ? "未啟用" : app.maintenance ? "維護中" : "已啟用"}
                  tone={!app.enabled ? "quiet" : app.maintenance ? "warn" : "good"}
                />
              )
            }
            description={[
              kindLabel(app),
              isRoute && ready ? ready.route.hostname : hostOf(app.url),
              console ? (app.owner ? `負責人 ${app.owner.name}` : "管理員管理") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            actions={
              <a
                href={app.url}
                target="_blank"
                rel="noopener noreferrer"
                className="-mr-2 inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-[17px] text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                開啟
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            }
            className="lg:mb-6"
          />
        }
      >
        {" "}
        {content}
      </SectionLayout>
    </>
  );
}

/** A new sign-in app for a route: its name, category and address, and an example callback. */
function routeDraft(
  app: { name: string; category: string; url: string },
  label: string,
): RouteSsoDraft {
  const host = hostOf(app.url);
  return {
    name: app.name,
    slug: /^[a-z]/.test(label) ? `${label}-sso` : "",
    category: app.category,
    url: app.url,
    redirectPlaceholder: `https://${host}/…`,
  };
}
