import { NavAddButton } from "@/ui/nav-actions";
import type { Placement } from "./directory-position";
import { AppWindow, Network, Waypoints } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  createApplication,
  applyIconPreset,
  disableApplication,
  enableApplication,
  getAdminApps,
  getAppCategories,
  removeApplicationIcon,
  setAppPosition,
  updateApplication,
  uploadApplicationIcon,
  type CreateApplicationInput,
} from "@/api/client";
import type { Crumb } from "@/components/breadcrumbs";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { FlowDialog } from "@/components/flow-dialog";
import { SectionLayout } from "@/components/section-layout";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import type { RoutePath } from "@/app/routes";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { linkRouteSso, loadAppRoutes, type AppRoutesOverview } from "@/features/app-routes/client";
import { NetworksPage } from "@/features/app-routes/components/networks-view";
import { NewRouteView } from "@/features/app-routes/components/new-route-view";
import { syncPending } from "@/features/app-routes/lib/sync-status";
import type { AppChanges } from "@/features/applications/components/app-shared";
import { NewAppView } from "@/features/applications/components/new-app-view";
import { GatewayDocsButton } from "@/features/integration-docs/link";
import { useResource } from "@/hooks/use-resource";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { tourAnchors } from "@/features/tours/catalog";
import { tourSucceeded } from "@/features/tours/store";
import { useNavigate } from "@/lib/navigate";
import { queryClient } from "@/lib/query-client";
import { DirectoryList } from "./directory-list";
import { EntryScreen, type EntryNav, type RouteState } from "./entry-screen";
import { kindOf, mergeCategories } from "./model";
import { AppKindsHelp } from "./app-kinds-help";
import { pickerInfo } from "./app-kinds";
import { NewItemChooser } from "./new-item";
import { RoutesList } from "./routes-list";
import {
  catalogDepth,
  catalogPath,
  entryView,
  isConsoleBase,
  isRoutesBase,
  useCatalogPages,
  viewUnderRoute,
  type CatalogBase,
  type CatalogView,
  type NewKind,
} from "./views";

const titles: Record<CatalogBase, string> = {
  "/admin/apps": "應用目錄",
  "/admin/routes": "自架服務",
  "/services/apps": "我的應用",
  "/services/routes": "自架服務",
};

const newTitles = { bookmark: "新增書籤", sso: "新增單一登入應用", route: "新增自架服務" } as const;

/** Why no route can be added yet, in the words of the chooser; null when one can. */
function routeBlocked(data: AppRoutesOverview | null, isAdmin: boolean): string | null {
  if (!data) return "正在讀取自架服務設定…";
  if (!data.suffix) return "伺服器尚未設定自架服務網域";
  if (!data.allowAnyUpstream && data.networks.length === 0)
    return isAdmin ? "先到自架服務設定可轉送網段" : "管理員設定可轉送網段後即可新增";
  return null;
}

function description(base: CatalogBase, suffix: string | null): string {
  switch (base) {
    case "/admin/apps":
      return "所有帳號的書籤、單一登入應用與自架服務。新的應用先是未啟用的草稿。";
    case "/services/apps":
      return "你建立的書籤、單一登入應用與自架服務。新的應用先是未啟用的草稿。";
    default:
      return `讓 *.${suffix ?? "apps.example.com"} 的網址連到內部服務，並決定誰能開啟。儲存後立即生效，10 秒內可以復原。${isConsoleBase(base) ? "這裡是所有成員的自架服務。" : ""}`;
  }
}

/**
 * 應用目錄 / 我的應用 and 自架服務, in 管理主控台 (every member's entries) and 我的工作區 (the
 * viewer's own, the same cached lists narrowed): a list with its section header, an entry's
 * page with its tabs, the create flows, and (console) 網段. Every page has its own URL below the
 * list it was opened from.
 */
export function CatalogPage({
  base,
  viewer: person,
}: {
  base: CatalogBase;
  /** Unused: pages below link with the app's router (kept for the shell's call). */
  goTo?: (path: RoutePath) => void;
  /** Admins see every entry in the console; in 我的工作區 everyone sees only their own. */
  viewer: { id: string; isAdmin: boolean };
}) {
  // 我的工作區 (/services/*): an admin sees and acts exactly as a member does.
  const console = isConsoleBase(base);
  const viewer = { id: person.id, isAdmin: person.isAdmin && console };
  const ownOnly = !console && person.isAdmin;
  const [appsResource, reloadApps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [routesResource, reloadRoutes] = useResource(
    loadAppRoutes,
    ["admin", "app-routes"],
    true,
    true,
  );
  const [categoriesResource, reloadCategories] = useResource(getAppCategories, [
    "admin",
    "app-categories",
  ]);
  const pages = useCatalogPages(base);
  const { view, go, replace, back } = pages;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const reauth = useReauth();
  // 新增 is a dialog over the list: its step list (from the form) and the 說明 dialog.
  const [progress, setProgress] = useState<{
    kind: string;
    steps: string[];
    current: number;
  } | null>(null);
  const [chosen, setChosen] = useState<NewKind>("route");
  const [helpOpen, setHelpOpen] = useState(false);
  const title = titles[base];
  const hrefOf = (next: CatalogView) => catalogPath(base, next);
  // A change to an entry shows in both lists, and a new category in every picker.
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: ["apps"] });
    reloadApps();
    reloadRoutes();
    reloadCategories();
  };

  const allApps = appsResource.status === "ready" ? appsResource.value : [];
  // The same cached lists as the console, narrowed here: switching contexts reads nothing new.
  const apps = ownOnly ? allApps.filter((item) => item.mine) : allApps;
  const allRoutes = routesResource.status === "ready" ? routesResource.value : null;
  const owned = new Set(apps.map((item) => item.id));
  const routes =
    allRoutes && ownOnly
      ? { ...allRoutes, routes: allRoutes.routes.filter((route) => owned.has(route.applicationId)) }
      : allRoutes;
  const app = "id" in view ? apps.find((item) => item.id === view.id) : undefined;
  // A route and its sign-in app are one entry: the route's.
  const linkedSso = app?.ssoApplicationId
    ? apps.find((item) => item.id === app.ssoApplicationId)
    : undefined;
  const ownerEntry =
    app?.routeApplicationId && apps.some((item) => item.id === app.routeApplicationId)
      ? app.routeApplicationId
      : null;
  useEffect(() => {
    if (ownerEntry && "id" in view) replace(viewUnderRoute(view, ownerEntry));
  }, [ownerEntry, view, replace]);

  // 自架服務 and every route page follow the gateway while it is still taking a change, so the
  // state settles by itself; once every gateway holds the newest version nothing is re-read.
  const polling =
    (isRoutesBase(base) || (app !== undefined && kindOf(app) === "route")) &&
    routes !== null &&
    syncPending(routes.sync);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible")
        void queryClient.refetchQueries({
          queryKey: ["admin", "app-routes"],
          exact: true,
          type: "active",
        });
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [polling]);

  /** Runs one change, reports it and reloads; true when it worked. */
  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      reload();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function placeCreated(id: string, placement: Placement) {
    try {
      if (!placement.listed) await updateApplication(id, { listed: false });
      else if (placement.after !== undefined) await setAppPosition(id, placement.after);
      return true;
    } catch {
      toast.error("應用已建立，但列表設定未儲存。請到「列表顯示」重試。");
      return false;
    }
  }

  /** Creates the app and lands on it; for a route, also links it and lands on its SSO page. */
  async function create(
    input: CreateApplicationInput,
    forRoute?: { entryId: string; routeId: string },
    placement?: Placement,
  ) {
    setBusy(true);
    setCreateError("");
    try {
      const created = await reauth(() => createApplication(input));
      if (forRoute) {
        try {
          await linkRouteSso(forRoute.routeId, created.id);
        } catch (error) {
          // The app exists; it simply stays its own entry until attached.
          toast.error(errorMessage(error, `已建立「${created.name}」，但沒能附加到自架服務。`));
          reload();
          replace(entryView(created.id, "sso"));
          return true;
        }
        toast.success(`已建立並附加「${created.name}」`);
        reload();
        replace(entryView(forRoute.entryId, "sso"));
        return true;
      }
      tourSucceeded("app.add");
      if (!placement || (await placeCreated(created.id, placement)))
        toast.success(`已建立「${created.name}」草稿`);
      reload();
      replace(entryView(created.id, input.protocolSettings ? "sso" : "overview"));
      return true;
    } catch (error) {
      if (!(error instanceof ReauthCancelled))
        setCreateError(errorMessage(error, "暫時無法建立應用。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const root: Crumb = console
    ? { label: "管理主控台", href: "/admin" }
    : { label: "我的工作區", href: "/" };
  const product: Crumb = { label: title, href: base, onNavigate: () => back({ name: "list" }) };
  const crumbs = (levels: Crumb[]) => [root, product, ...levels];
  const refreshing =
    (appsResource.status === "ready" && appsResource.refreshing) ||
    (routesResource.status === "ready" && routesResource.refreshing);
  const creating = view.name === "new" || view.name === "new-kind";
  const listLevel = view.name === "list" || view.name === "networks" || creating;
  const newRoute = isRoutesBase(base)
    ? `${base}/new`
    : catalogPath(console ? "/admin/routes" : "/services/routes", { name: "new" });
  const blocked = routeBlocked(routes, viewer.isAdmin);
  const openNetworks = () =>
    base === "/admin/routes" ? go({ name: "networks" }) : navigate("/admin/routes/networks");

  const section = (children: ReactNode) => (
    <ListSection
      base={base}
      crumbs={crumbs([])}
      title={title}
      description={description(base, routes?.suffix ?? null)}
      refreshing={refreshing}
      tab={view.name === "networks" ? "networks" : "list"}
      onTab={(next) => replace(next === "networks" ? { name: "networks" } : { name: "list" })}
      hrefOf={hrefOf}
      actions={
        view.name === "networks" ? undefined : isRoutesBase(base) ? (
          <>
            <GatewayDocsButton />
            <NavAddButton
              label="新增自架服務"
              onClick={() => go({ name: "new-kind", kind: "route" })}
            />
          </>
        ) : (
          <NavAddButton
            label="新增應用"
            tour={tourAnchors.appNew}
            onClick={() => go({ name: "new" })}
          />
        )
      }
    >
      {children}
    </ListSection>
  );

  let content: ReactNode;
  const loaded = appsResource.status === "ready" && (!isRoutesBase(base) || routes);
  if (!loaded) {
    const failed =
      appsResource.status === "error"
        ? appsResource.message
        : routesResource.status === "error"
          ? routesResource.message
          : null;
    const state = (
      <PageState
        status={failed !== null ? "error" : "loading"}
        message={failed ?? undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={4} />}
      />
    );
    content = listLevel ? (
      section(state)
    ) : (
      <>
        <PageHeader breadcrumbs={crumbs([])} title={title} />
        {state}
      </>
    );
  } else if (view.name === "networks")
    content = section(
      routes ? (
        <NetworksPage data={routes} reload={reload} />
      ) : (
        <PageState status="loading" onRetry={reloadRoutes} skeleton={<ListSkeleton rows={3} />} />
      ),
    );
  // The list stays behind 新增 (a dialog over it, below).
  else if (view.name === "list" || creating)
    content = section(
      isRoutesBase(base) && routes ? (
        <RoutesList
          data={routes}
          isAdmin={viewer.isAdmin}
          hrefOf={(id) => hrefOf(entryView(id))}
          open={(id) => go(entryView(id))}
          create={() => go({ name: "new-kind", kind: "route" })}
          reload={reload}
          openNetworks={openNetworks}
          refreshing={refreshing}
        />
      ) : (
        <DirectoryList
          apps={apps}
          viewer={viewer}
          hrefOf={(id) => hrefOf(entryView(id))}
          open={(id) => go(entryView(id))}
          create={() => go({ name: "new" })}
          reload={reload}
          refreshing={refreshing}
        />
      ),
    );
  else if (!app)
    content = (
      <>
        <PageHeader breadcrumbs={crumbs([{ label: "找不到", href: "" }])} title="找不到這個應用" />
        <EmptyState
          icon={<AppWindow />}
          title="找不到這個應用"
          info="可能已被刪除，或不是你管理的。"
          action={
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => replace({ name: "list" })}
            >
              回到{title}
            </Button>
          }
        />
      </>
    );
  else {
    const isRoute = kindOf(app) === "route";
    const route = isRoute
      ? routes?.routes.find((item) => item.applicationId === app.id)
      : undefined;
    const routeState: RouteState | null = !isRoute
      ? null
      : routes && route
        ? { status: "ready", data: routes, route }
        : {
            status: routesResource.status === "error" ? "error" : "loading",
            message: routesResource.status === "error" ? routesResource.message : undefined,
            retry: reloadRoutes,
          };
    const nav: EntryNav = { hrefOf, go, replace, back, crumbs, navigate };
    content = (
      <EntryScreen
        app={app}
        view={view}
        nav={nav}
        console={viewer.isAdmin}
        route={routeState}
        linkedSso={linkedSso}
        ssoCandidates={apps.filter((item) => item.linkable)}
        categories={mergeCategories(
          categoriesResource.status === "ready" ? categoriesResource.value : [],
          apps,
        )}
        busy={busy || ssoBusy}
        refreshing={refreshing}
        newRouteHref={newRoute}
        run={run}
        reload={reload}
        onSave={(target, changes: AppChanges, after) =>
          run(
            async () => {
              const edited = Object.keys(changes).length > 0;
              if (edited) await updateApplication(target.id, changes);
              if (after !== undefined) {
                try {
                  await setAppPosition(target.id, after);
                } catch (error) {
                  reload();
                  if (edited)
                    throw new UserFacingError("列表顯示已更新，但位置未儲存。請重新選擇位置。");
                  throw error;
                }
              }
            },
            "已儲存",
            "暫時無法儲存，請重新整理再試。",
          )
        }
        onIconUpload={(file) =>
          run(() => uploadApplicationIcon(app.id, file, app.iconId), "圖示已更新", "圖示上傳失敗。")
        }
        onIconPreset={(choice) =>
          run(
            () => applyIconPreset({ appId: app.id }, choice, app.iconId),
            "圖示已更新",
            "圖示沒有套用，請再試一次。",
          )
        }
        onIconRemove={() =>
          app.iconId
            ? run(
                () => removeApplicationIcon(app.id, app.iconId!),
                "圖示已移除",
                "暫時無法移除圖示。",
              )
            : Promise.resolve(false)
        }
        onEnable={() =>
          run(
            () => enableApplication(app.id),
            `已啟用「${app.name}」`,
            "暫時無法啟用，請確認設定。",
          )
        }
        onDisable={() =>
          run(() => disableApplication(app.id), `已停用「${app.name}」`, "暫時無法停用。")
        }
        onDeleted={() => {
          replace({ name: "list" });
          reload();
        }}
        onSsoBusyChange={setSsoBusy}
        createSso={(input) =>
          route ? create(input, { entryId: app.id, routeId: route.id }) : Promise.resolve(false)
        }
        createError={createError}
      />
    );
  }

  // 新增應用 (and 新增自架服務 in 應用路由): one dialog over the list, its steps are the form's.
  const kind = view.name === "new-kind" ? view.kind : null;
  const stepsOf = kind && progress?.kind === kind ? progress : null;
  let form: ReactNode = null;
  if (creating) {
    const categories = mergeCategories(
      categoriesResource.status === "ready" ? categoriesResource.value : [],
      apps,
    );
    if (!kind)
      form = (
        <NewItemChooser
          kind={chosen}
          setKind={setChosen}
          onNext={() => go({ name: "new-kind", kind: chosen })}
          routePending={!routes && routesResource.status === "loading"}
          routeBlocked={routesResource.status === "error" ? routesResource.message : blocked}
        />
      );
    else if (kind === "route")
      form = !routes ? (
        <PageState
          status={routesResource.status === "error" ? "error" : "loading"}
          message={routesResource.status === "error" ? routesResource.message : undefined}
          onRetry={reloadRoutes}
          skeleton={<ListSkeleton rows={3} />}
        />
      ) : blocked ? (
        // Checked before the first step: a form that cannot succeed is not offered.
        <EmptyState
          icon={<Network />}
          title="還不能新增自架服務"
          info={blocked}
          action={
            viewer.isAdmin &&
            routes.suffix && (
              <Button className="rounded-full" onClick={openNetworks}>
                <Network />
                設定可轉送網段
              </Button>
            )
          }
        />
      ) : (
        <NewRouteView
          data={routes}
          categories={categories}
          back={() => back(isRoutesBase(base) ? { name: "list" } : { name: "new" })}
          onCreated={async (created, after) => {
            if (after !== undefined)
              await placeCreated(created.applicationId, { listed: true, after });
            tourSucceeded("app.add");
            replace(entryView(created.applicationId));
          }}
          onProgress={(next) => setProgress({ kind, ...next })}
          reload={reload}
        />
      );
    else
      form = (
        <NewAppView
          key={kind}
          kind={kind}
          categories={categories}
          customClientId={viewer.isAdmin}
          busy={busy}
          error={createError}
          back={() => back({ name: "new" })}
          onProgress={(next) => setProgress({ kind, ...next })}
          onSubmit={(input, placement) => create(input, undefined, placement)}
        />
      );
  }

  // Tabs of one list or of one entry keep one key, so only a change of depth slides.
  const viewKey = listLevel ? "list" : "id" in view ? `entry/${view.id}` : catalogPath(base, view);
  return (
    <>
      <ViewTransition viewKey={viewKey} depth={catalogDepth(view)}>
        {content}
      </ViewTransition>
      <FlowDialog
        open={creating}
        description="選擇應用類型並設定存取方式。"
        onClose={() => replace({ name: "list" })}
        title={kind ? newTitles[kind] : "新增應用"}
        info={
          kind ? undefined : (
            <>
              {pickerInfo}
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="ml-2 text-link underline-offset-2 hover:underline"
              >
                了解更多
              </button>
            </>
          )
        }
        steps={stepsOf?.steps}
        current={stepsOf?.current}
        stepKey={kind ?? "choose"}
      >
        <ViewTransition viewKey={kind ?? "choose"} depth={kind ? 1 : 0}>
          {form}
        </ViewTransition>
      </FlowDialog>
      <AppKindsHelp open={helpOpen} onOpenChange={setHelpOpen} />
    </>
  );
}

/**
 * The list-level header (breadcrumbs, title, actions) and, in the console's 自架服務, the
 * 自架服務 · 網段 sub-nav; they stay mounted while only the content below changes.
 */
function ListSection({
  base,
  crumbs,
  title,
  description,
  actions,
  refreshing,
  tab,
  onTab,
  hrefOf,
  children,
}: {
  base: CatalogBase;
  crumbs: Crumb[];
  title: string;
  description: string;
  actions?: ReactNode;
  refreshing: boolean;
  tab: "list" | "networks";
  onTab: (tab: "list" | "networks") => void;
  hrefOf: (view: CatalogView) => string;
  children: ReactNode;
}) {
  const withNetworks = base === "/admin/routes";
  const header = (
    <PageHeader
      breadcrumbs={crumbs}
      title={title}
      info={description}
      actions={actions}
      refreshing={refreshing}
    />
  );
  if (!withNetworks)
    return (
      <>
        {header}
        {children}
      </>
    );
  return (
    <SectionLayout
      label="自架服務頁面"
      title={title}
      crumbs={crumbs}
      header={header}
      value={tab}
      root="list"
      phoneRoot="list+content"
      onSelect={onTab}
      pages={[
        { value: "list", label: "自架服務", icon: Network, href: hrefOf({ name: "list" }) },
        { value: "networks", label: "網段", icon: Waypoints, href: hrefOf({ name: "networks" }) },
      ]}
    >
      {children}
    </SectionLayout>
  );
}
