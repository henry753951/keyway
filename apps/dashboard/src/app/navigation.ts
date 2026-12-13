import {
  AppWindow,
  Bell,
  Bot,
  ClipboardList,
  Gauge,
  HardDrive,
  LayoutGrid,
  Megaphone,
  Network,
  RefreshCcw,
  Shield,
  ShieldCheck,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { canOpenRoute, isConsoleRoute, routeLabel, type RoutePath } from "./routes";
import { tabHolds } from "./tab-bar";

/**
 * Keyway's console structure: two contexts (我的工作區 for everyone, 管理主控台 for admins),
 * each a sidebar tree of products with one level of children, and the breadcrumbs and context
 * switch derived from it.
 * Plain data and pure functions, so the routing and permission rules can be tested.
 */

export type ConsoleContext = "workspace" | "console";

export const contextLabel: Record<ConsoleContext, string> = {
  workspace: "我的工作區",
  console: "管理主控台",
};
export const contextDescription: Record<ConsoleContext, string> = {
  workspace: "你擁有、使用或被分享的資源",
  console: "所有成員的資源與系統設定",
};
export const contextHome: Record<ConsoleContext, RoutePath> = {
  workspace: "/",
  console: "/admin",
};

export type NavChild = {
  href: string;
  label: string;
  /** Shown under two products: it never makes this product the active one. */
  alias?: boolean;
};
export type NavNode = {
  path: RoutePath;
  label: string;
  /** Phone tab bar label. */
  short: string;
  icon: LucideIcon;
  children?: NavChild[];
  /**
   * The page draws its own sub-page navigation (SectionLayout: tabs, split view or drill-in), so
   * the sidebar does not repeat the children (2026-12-02: they showed twice at iPad widths).
   */
  ownNav?: true;
};
export type NavGroup = { title?: string; items: NavNode[] };

const workspaceTree: NavGroup[] = [
  {
    items: [
      // The home page is the launcher; it is in both sidebars.
      { path: "/", label: "應用", short: "應用", icon: LayoutGrid },
      { path: "/notifications", label: "通知", short: "通知", icon: Bell },
      { path: "/status", label: "服務狀態", short: "狀態", icon: Gauge },
      { path: "/announcements", label: "公告", short: "公告", icon: Megaphone },
    ],
  },
  {
    title: "服務",
    items: [
      { path: "/services/apps", label: "我的應用", short: "我的", icon: AppWindow },
      {
        path: "/services/routes",
        label: "自架服務",
        short: "自架服務",
        icon: Network,
        children: [
          { href: "/services/routes", label: "自架服務" },
          { href: "/docs/gateway", label: "應用整合" },
        ],
      },
    ],
  },
  {
    title: "帳號",
    items: [
      {
        path: "/account",
        label: "個人資料",
        ownNav: true,
        short: "帳號",
        icon: UserRound,
        children: [
          { href: "/account", label: "個人資料" },
          { href: "/account/notifications", label: "通知設定" },
          { href: "/account/app-consents", label: "授權的應用" },
          { href: "/account/nas", label: "NAS 帳號" },
        ],
      },
      {
        path: "/security",
        label: "帳號安全",
        ownNav: true,
        short: "安全",
        icon: Shield,
        children: [
          { href: "/security", label: "概覽" },
          { href: "/security/passkeys", label: "Passkey" },
          { href: "/security/authenticator", label: "驗證器" },
          { href: "/security/linked", label: "連結帳號" },
          { href: "/security/sessions", label: "登入裝置" },
          { href: "/security/tokens", label: "權杖" },
        ],
      },
    ],
  },
];

const consoleTree: NavGroup[] = [
  {
    items: [
      { path: "/admin", label: "總覽", short: "總覽", icon: Gauge },
      // Shared with 我的工作區: the launcher stays one click away while administering.
      { path: "/", label: "應用", short: "應用", icon: LayoutGrid },
      { path: "/admin/users", label: "帳號", short: "帳號", icon: UsersRound },
      { path: "/admin/roles", label: "角色", short: "角色", icon: UsersRound },
    ],
  },
  {
    title: "服務",
    items: [
      { path: "/admin/apps", label: "應用目錄", short: "目錄", icon: AppWindow },
      {
        path: "/admin/routes",
        label: "自架服務",
        short: "自架服務",
        icon: Network,
        children: [
          { href: "/admin/routes", label: "所有自架服務" },
          { href: "/docs/gateway", label: "應用整合" },
        ],
      },
      { path: "/status", label: "服務狀態", short: "狀態", icon: Gauge },
      { path: "/admin/nas", label: "NAS 帳號", short: "NAS", icon: HardDrive },
    ],
  },
  {
    title: "維運",
    items: [
      { path: "/admin/tokens", label: "權杖", short: "權杖", icon: Bot },
      { path: "/admin/sign-in", label: "登入防護", short: "防護", icon: ShieldCheck },
      { path: "/admin/sync", label: "GitHub 同步", short: "同步", icon: RefreshCcw },
      { path: "/admin/notifications", label: "通知紀錄", short: "通知", icon: Bell },
      { path: "/admin/audit", label: "稽核紀錄", short: "稽核", icon: ClipboardList },
    ],
  },
];

export type NavOptions = {
  roles: readonly string[];
};

/** The sidebar of one context, as this person may see it. */
export function navTree(context: ConsoleContext, options: NavOptions): NavGroup[] {
  const tree = context === "console" ? consoleTree : workspaceTree;
  return tree
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canOpenRoute(item.path, options.roles)),
    }))
    .filter((group) => group.items.length > 0);
}

const isAt = (pathname: string, href: string) =>
  pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));

/**
 * The phone's back link when the page names no parent itself (its header's breadcrumbs, else the
 * shell's trail, `parentOf`): a section a phone tab stands for goes back to that tab (帳號安全 to
 * 個人), and a page below its route (an item, even one that failed to load) to the route.
 */
export function fallbackParent(
  groups: NavGroup[],
  route: RoutePath,
  pathname: string,
): Crumb | undefined {
  const nodes = groups.flatMap((group) => group.items);
  const holder = nodes.find((node) => node.path !== route && tabHolds(node, route));
  if (holder && pathname === route) return { label: holder.label, href: holder.path };
  if (pathname !== route && isAt(pathname, route)) return { label: routeLabel(route), href: route };
  return undefined;
}

/** The child whose href matches the path best (the longest one), if any. */
export function activeChild(node: NavNode, pathname: string): NavChild | undefined {
  return (node.children ?? [])
    .filter((child) => isAt(pathname, child.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** Whether a product holds the page: its own path, or one of its (non-alias) children. */
export function holds(node: NavNode, route: RoutePath): boolean {
  return (
    node.path === route ||
    (node.children ?? []).some((child) => !child.alias && child.href === route)
  );
}

/** The product in a context's tree that holds a page. */
export function productOf(context: ConsoleContext, route: RoutePath): NavNode | undefined {
  const tree = context === "console" ? consoleTree : workspaceTree;
  return tree.flatMap((group) => group.items).find((node) => holds(node, route));
}

/**
 * Pages everyone uses (the launcher at /, 應用整合): in both sidebars, and opening one keeps
 * the context one is in rather than switching (2026-12-02).
 */
const sharedRoutes = new Set<RoutePath>(["/", "/docs/gateway", "/status"]);

/** The context a page belongs to; shared pages stay in the one remembered. */
export function contextOf(route: RoutePath, remembered: ConsoleContext): ConsoleContext {
  if (sharedRoutes.has(route)) return remembered;
  return isConsoleRoute(route) ? "console" : "workspace";
}

export type Crumb = { label: string; href: string };

/**
 * Breadcrumbs for a page at the shell's level: context › product › child. Pages with their
 * own sub-pages (a route) add theirs after these.
 */
export function trailFor(route: RoutePath, context: ConsoleContext): Crumb[] {
  const root: Crumb = { label: contextLabel[context], href: contextHome[context] };
  if (route === contextHome[context]) return [root];
  const product = productOf(context, route);
  if (!product) return [root, { label: routeLabel(route), href: route }];
  const trail = [root, { label: product.label, href: product.path }];
  if (product.path !== route) {
    const child = product.children?.find((item) => item.href === route);
    trail.push({ label: child?.label ?? routeLabel(route), href: route });
  }
  return trail;
}

/** Same page in the other context (list level), from the spec's pairs. */
const equivalents: [workspace: string, console: string][] = [
  ["/services/apps", "/admin/apps"],
  ["/services/routes", "/admin/routes"],
  ["/security/tokens", "/admin/tokens"],
  ["/account/nas", "/admin/nas"],
  ["/docs/gateway", "/docs/gateway"],
  ["/status", "/status"],
];

/** Where switching context leads: the equivalent page when there is one, else the overview. */
export function switchTarget(pathname: string, to: ConsoleContext): string {
  for (const [workspace, admin] of equivalents) {
    const [from, target] = to === "console" ? [workspace, admin] : [admin, workspace];
    if (isAt(pathname, from)) return target;
  }
  return contextHome[to];
}

const CONTEXT_KEY = "keyway:context";

export function rememberedContext(): ConsoleContext {
  try {
    return localStorage.getItem(CONTEXT_KEY) === "console" ? "console" : "workspace";
  } catch {
    return "workspace";
  }
}

export function rememberContext(context: ConsoleContext): void {
  try {
    localStorage.setItem(CONTEXT_KEY, context);
  } catch {
    // Blocked storage: the context still follows the URL.
  }
}

/** Every page a context lists, flattened (children included), for the command palette. */
export function pagesOf(groups: NavGroup[]): { label: string; href: string; parent?: string }[] {
  return groups.flatMap((group) =>
    group.items.flatMap((node) => [
      { label: node.label, href: node.path },
      ...(node.children ?? [])
        .filter((child) => child.href !== node.path)
        .map((child) => ({ label: child.label, href: child.href, parent: node.label })),
    ]),
  );
}
