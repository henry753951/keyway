/**
 * The dashboard's top-level pages: their paths, names and who may open them. The sidebar tree,
 * the two contexts (我的工作區 / 管理主控台) and breadcrumbs live in ./navigation.
 */

export type RoutePath =
  | "/"
  | "/account"
  | "/account/nas"
  | "/account/notifications"
  | "/account/app-consents"
  | "/notifications"
  | "/status"
  | "/announcements"
  | "/security"
  | "/security/passkeys"
  | "/security/authenticator"
  | "/security/linked"
  | "/security/sessions"
  | "/security/tokens"
  | "/services/apps"
  | "/services/routes"
  | "/admin"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/routes"
  | "/admin/nas"
  | "/admin/tokens"
  | "/admin/notifications"
  | "/admin/roles"
  | "/admin/sign-in"
  | "/admin/sync"
  | "/admin/audit"
  | "/docs/gateway";

const labels: Record<RoutePath, string> = {
  "/": "應用",
  "/account": "個人資料",
  "/account/nas": "NAS 帳號",
  "/account/notifications": "通知設定",
  "/account/app-consents": "授權的應用",
  "/notifications": "通知",
  "/status": "服務狀態",
  "/announcements": "公告",
  "/security": "帳號安全",
  "/security/passkeys": "Passkey",
  "/security/authenticator": "驗證器與復原碼",
  "/security/linked": "連結的帳號",
  "/security/sessions": "登入裝置",
  "/security/tokens": "權杖",
  "/services/apps": "我的應用",
  "/services/routes": "自架服務",
  "/admin": "管理總覽",
  "/admin/users": "成員",
  "/admin/apps": "應用目錄",
  "/admin/routes": "自架服務",
  "/admin/nas": "NAS 帳號",
  "/admin/tokens": "權杖",
  "/admin/notifications": "通知紀錄",
  "/admin/roles": "角色",
  "/admin/sign-in": "登入防護",
  "/admin/sync": "GitHub 同步",
  "/admin/audit": "稽核紀錄",
  "/docs/gateway": "應用整合",
};

const allPaths = Object.keys(labels) as RoutePath[];
export const isRoutePath = (path: string): path is RoutePath =>
  allPaths.some((value) => value === path);

/** Members (and admins) may use 服務. */
export const canUseServices = (roles: readonly string[]) =>
  roles.includes("admin") || roles.includes("member");

const serviceRoutes = new Set<RoutePath>(["/services/apps", "/services/routes", "/docs/gateway"]);

/** 管理主控台: `/admin` and everything below it. */
export const isConsoleRoute = (route: string) => route === "/admin" || route.startsWith("/admin/");

/**
 * Who may open a page. The server enforces the same rules on every read and change; this only
 * keeps members from landing on console pages that would fail.
 */
export function canOpenRoute(route: RoutePath, roles: readonly string[]): boolean {
  if (roles.includes("admin")) return true;
  if (isConsoleRoute(route)) return false;
  if (serviceRoutes.has(route)) return canUseServices(roles);
  return true;
}

/** Sections whose own sub-pages live under their path (e.g. /admin/routes/a/<id>). */
const nestedSections: RoutePath[] = [
  "/announcements",
  "/account/notifications",
  "/account/nas",
  "/security/passkeys",
  // 登入裝置 › 全部登入裝置: /security/sessions/all.
  "/security/sessions",
  "/admin/users",
  "/admin/roles",
  "/services/apps",
  "/services/routes",
  "/admin/apps",
  "/admin/routes",
  "/admin/nas",
  "/security/tokens",
  "/admin/tokens",
];

/** The page a path belongs to: itself, or the section whose sub-page it is. */
export function routeOf(pathname: string): RoutePath {
  return (
    allPaths.find((value) => value === pathname) ??
    nestedSections.find((section) => pathname.startsWith(`${section}/`)) ??
    "/"
  );
}

export const currentRoute = (): RoutePath => routeOf(window.location.pathname);

/** Old addresses that moved; returns the new path (with its sub-path), or null. */
export function redirectFor(pathname: string, roles: readonly string[]): string | null {
  if (pathname === "/apps" || pathname === "/apps/") return "/";
  if (roles.includes("admin")) return null;
  for (const [from, to] of [
    ["/admin/apps", "/services/apps"],
    ["/admin/routes", "/services/routes"],
  ] as const)
    if (pathname === from || pathname.startsWith(`${from}/`))
      return to + pathname.slice(from.length);
  return null;
}

/** Fired after the app changes the URL itself, so nested sections can follow it. */
export const LOCATION_CHANGED = "keyway:location";
/** Fired after a section moves between its own sub-pages, so the shell's nav can follow. */
export const PATH_CHANGED = "keyway:path";

/**
 * Pages that share one header and sub-nav (帳號安全, 個人資料): moving between their
 * tabs keeps the section mounted, so the page does not slide or reload.
 */
const sections = ["/security", "/account"] as const;

/** The section a page belongs to, or the page itself. */
export function sectionOf(route: RoutePath): string {
  return sections.find((section) => route === section || route.startsWith(`${section}/`)) ?? route;
}

export function routeLabel(path: RoutePath): string {
  return labels[path] ?? "Keyway";
}
