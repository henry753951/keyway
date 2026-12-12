import { useNestedPages } from "@/lib/nested-pages";

/**
 * 應用目錄 / 我的應用 (…/apps) and 自架服務 (…/routes), in 管理主控台 and 我的工作區, share one
 * set of pages: an entry's page with its tabs and the pages below them, and 新增. They live
 * below either list, so going back returns where one came from.
 */
export type CatalogBase = "/admin/apps" | "/admin/routes" | "/services/apps" | "/services/routes";
/** 自架服務's list (in either context): its 新增 goes straight to a new route. */
export const isRoutesBase = (base: CatalogBase) => base.endsWith("/routes");
/** 管理主控台: every member's entries. 我的工作區 shows only the viewer's own. */
export const isConsoleBase = (base: CatalogBase) => base.startsWith("/admin/");
export type NewKind = "bookmark" | "sso" | "route";
export const newKinds: readonly NewKind[] = ["bookmark", "sso", "route"];

/**
 * An entry's tabs, each its own URL. Which ones show depends on its kind: an app has
 * 概覽 · 登入設定 · 自架服務 · 存取 · 活動 · 設定, a route 概覽 · 規則 · 存取 · 同步 · 活動 · 設定.
 */
export const entryTabs = [
  "overview",
  "sso",
  "routes",
  "rules",
  "access",
  "sync",
  "activity",
  "settings",
] as const;
export type EntryTab = (typeof entryTabs)[number];

/**
 * Pages below 設定 (and 存取's 誰看得到 on a route), one setting each. `visibility` is who sees
 * a route's entry in the directory; an app edits that inline on its 存取 tab.
 */
export const settingPages = ["basics", "icon", "listing", "maintenance", "visibility"] as const;
export type SettingPage = (typeof settingPages)[number];

/** Pages below a route's 存取 tab: who may open it (存取方式, 帳號), 存取預覽 and 服務權杖. */
export const accessPages = [
  "mode",
  "members",
  "externals",
  "patterns",
  "guests",
  "guest",
  "requests",
  "sign-in",
  "preview",
  "tokens",
] as const;
const externalsPages: readonly AccessPage[] = ["patterns", "guests", "requests", "sign-in"];
export type AccessPage = (typeof accessPages)[number];

export type CatalogView =
  | { name: "list" }
  /** 管理主控台 › 自架服務 › 網段: the networks routes may forward into. */
  | { name: "networks" }
  /** 新增: what to add. 自架服務's own 新增 goes straight to a route. */
  | { name: "new" }
  | { name: "new-kind"; kind: NewKind }
  /** An entry's tab. On a route, `sso` is its linked sign-in app's settings (under 存取). */
  | { name: "item"; id: string; tab: EntryTab }
  | { name: "section"; id: string; section: SettingPage }
  | { name: "sso-edit"; id: string }
  /** A route's linked sign-in app: who may sign in with it. */
  | { name: "sso-access"; id: string }
  /** A new sign-in app for a route, prefilled from the route and linked once created. */
  | { name: "sso-new"; id: string }
  | { name: "access"; id: string; page: AccessPage; key?: string };

const UUID = /^[0-9a-f-]{36}$/;
const find = <T extends string>(options: readonly T[], value: string | undefined) =>
  options.find((option) => option === value);

export const entryView = (id: string, tab: EntryTab = "overview"): CatalogView => ({
  name: "item",
  id,
  tab,
});

export function parseCatalogView(base: CatalogBase, pathname: string): CatalogView {
  const parts = pathname.slice(base.length).split("/").filter(Boolean);
  if (parts[0] === "networks" && base === "/admin/routes") return { name: "networks" };
  if (parts[0] === "new") {
    if (isRoutesBase(base)) return { name: "new-kind", kind: "route" };
    const kind = find(newKinds, parts[1]);
    return kind ? { name: "new-kind", kind } : { name: "new" };
  }
  if (parts[0] === "a" && parts[1] && UUID.test(parts[1])) {
    const id = parts[1];
    if (parts[2] === "sso") {
      if (parts[3] === "edit") return { name: "sso-edit", id };
      if (parts[3] === "access") return { name: "sso-access", id };
      if (parts[3] === "new") return { name: "sso-new", id };
      return entryView(id, "sso");
    }
    if (parts[2] === "access") {
      const page = find(accessPages, parts[3]);
      if (page === "guest" && parts[4] && UUID.test(parts[4]))
        return { name: "access", id, page, key: parts[4] };
      if (page && page !== "guest") return { name: "access", id, page };
      return entryView(id, "access");
    }
    const section = find(settingPages, parts[2]);
    if (section) return { name: "section", id, section };
    const tab = find(entryTabs, parts[2]);
    return entryView(id, tab && tab !== "overview" ? tab : "overview");
  }
  return { name: "list" };
}

export function catalogPath(base: CatalogBase, view: CatalogView): string {
  switch (view.name) {
    case "list":
      return base;
    case "networks":
      return `${base}/networks`;
    case "new":
      return `${base}/new`;
    case "new-kind":
      return isRoutesBase(base) ? `${base}/new` : `${base}/new/${view.kind}`;
    case "item":
      return view.tab === "overview" ? `${base}/a/${view.id}` : `${base}/a/${view.id}/${view.tab}`;
    case "section":
      return `${base}/a/${view.id}/${view.section}`;
    case "sso-edit":
      return `${base}/a/${view.id}/sso/edit`;
    case "sso-access":
      return `${base}/a/${view.id}/sso/access`;
    case "sso-new":
      return `${base}/a/${view.id}/sso/new`;
    case "access":
      return `${base}/a/${view.id}/access/${view.page}${view.page === "guest" && view.key ? `/${encodeURIComponent(view.key)}` : ""}`;
  }
}

/** The page an access page goes back to. */
export function accessParent(view: Extract<CatalogView, { name: "access" }>): CatalogView {
  if (view.page === "guest") return { name: "access", id: view.id, page: "guests" };
  if (externalsPages.includes(view.page)) return { name: "access", id: view.id, page: "externals" };
  return entryView(view.id, "access");
}

/** How deep a page sits, so moving between depths slides the right way (tabs never slide). */
export function catalogDepth(view: CatalogView): number {
  switch (view.name) {
    case "list":
    case "networks":
      return 0;
    case "new":
    case "item":
      return 1;
    case "access":
      return view.page === "guest" ? 4 : externalsPages.includes(view.page) ? 3 : 2;
    default:
      return 2;
  }
}

/** The tab a page sits under; null for pages outside an entry. */
export function tabOfView(view: CatalogView, isRoute: boolean): EntryTab | null {
  switch (view.name) {
    case "item":
      // A route's linked sign-in app belongs to who may open it.
      return isRoute && view.tab === "sso" ? "access" : view.tab;
    case "section":
      return view.section === "visibility" ? "access" : "settings";
    case "sso-edit":
      return isRoute ? "access" : "sso";
    case "sso-access":
    case "sso-new":
    case "access":
      return "access";
    default:
      return null;
  }
}

export function parentCatalogView(base: CatalogBase, view: CatalogView): CatalogView | null {
  switch (view.name) {
    case "list":
      return null;
    case "new-kind":
      return isRoutesBase(base) ? { name: "list" } : { name: "new" };
    case "section":
      return entryView(view.id, view.section === "visibility" ? "access" : "settings");
    case "sso-edit":
      return entryView(view.id, "sso");
    case "sso-access":
    case "sso-new":
      return entryView(view.id, "access");
    case "access":
      return accessParent(view);
    default:
      return { name: "list" };
  }
}

/**
 * A route's sign-in app has no pages of its own: an old link to them opens the same page under
 * the route's entry (its SSO settings, who may sign in), or the entry itself.
 */
export function viewUnderRoute(view: CatalogView, entryId: string): CatalogView {
  switch (view.name) {
    case "sso-edit":
      return { name: "sso-edit", id: entryId };
    case "item":
      if (view.tab === "sso") return entryView(entryId, "sso");
      if (view.tab === "access") return { name: "sso-access", id: entryId };
      return entryView(entryId);
    default:
      return entryView(entryId);
  }
}

const pair = (base: CatalogBase) =>
  [
    (pathname: string) => parseCatalogView(base, pathname),
    (view: CatalogView) => catalogPath(base, view),
  ] as const;

const pagesOf: Record<CatalogBase, ReturnType<typeof pair>> = {
  "/admin/apps": pair("/admin/apps"),
  "/admin/routes": pair("/admin/routes"),
  "/services/apps": pair("/services/apps"),
  "/services/routes": pair("/services/routes"),
};

/** The pages below one list, from and to the URL. */
export function useCatalogPages(base: CatalogBase) {
  const [parse, toPath] = pagesOf[base];
  return useNestedPages(parse, toPath);
}
