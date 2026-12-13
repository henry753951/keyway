import type { TabBar, TabBarUpdate } from "@/api/contract";
import { holds, type ConsoleContext, type NavGroup, type NavNode } from "./navigation";
import { pickTabs, type TabItem } from "@/ui/tab-model";
import type { RoutePath } from "./routes";

/**
 * The phone tab bar (docs/UI-PATTERNS.md, 手機分頁列): four entries, then 更多. Each person may
 * choose the four per context; GET /me carries the choice. The API accepts only the IDs in
 * `tabPriority` (TabBar in the contract, so a list that drifts fails to compile).
 */
export type TabId<C extends ConsoleContext = ConsoleContext> = TabBar[C][number];
export { moveItem } from "@/ui/tab-model";

/**
 * Every page that may be a tab, most important first. The default bar is the first four this
 * person can open; a page that drops out (no service access) is replaced by the next one.
 * 帳號安全 is never a tab of its own: 個人 (/account) stands for it (`tabHolds`).
 */
export const tabPriority: { [C in ConsoleContext]: TabId<C>[] } = {
  workspace: [
    "/account",
    "/",
    "/notifications",
    "/services/apps",
    "/announcements",
    "/status",
    "/services/routes",
  ],
  console: [
    "/admin",
    "/admin/users",
    "/admin/apps",
    "/admin/routes",
    "/",
    "/admin/nas",
    "/admin/tokens",
    "/admin/notifications",
    "/admin/roles",
    "/admin/sign-in",
    "/admin/sync",
    "/admin/audit",
  ],
};

export function toTabItem(node: NavNode): TabItem {
  return { id: node.path, href: node.path, label: node.short, title: node.label, icon: node.icon };
}

/** Pinned pages are gone from More. Keep operations separate only when both lists have room. */
export function moreGroups(
  context: ConsoleContext,
  groups: readonly NavGroup[],
  tabs: readonly NavNode[],
): NavGroup[] {
  const pinned = new Set(tabs.map((node) => node.path));
  const items = groups.flatMap((group) => group.items).filter((item) => !pinned.has(item.path));
  if (context === "console") {
    const ops = groups.find((group) => group.title === "維運");
    const resources = items.filter((item) => !ops?.items.includes(item));
    const operations = items.filter((item) => ops?.items.includes(item));
    if (resources.length >= 3 && operations.length >= 3)
      return [{ items: resources }, { title: ops?.title, items: operations }];
  }
  return items.length ? [{ items }] : [];
}

/**
 * The bar's four nodes: the person's choice (or the default order), keeping only pages they can
 * open now, filled from the priority list so the bar always has four when there are four.
 */
export function tabNodes(
  context: ConsoleContext,
  chosen: readonly string[] | undefined,
  nodes: readonly NavNode[],
): NavNode[] {
  const items = nodes.map((node) => ({ ...toTabItem(node), node }));
  return pickTabs(chosen?.length ? chosen : undefined, tabPriority[context], items).map(
    (item) => item.node,
  );
}

/** The request that stores `paths` (four tab IDs, or none for the default) for a context. */
export function tabBarUpdate(context: ConsoleContext, paths: readonly string[]): TabBarUpdate {
  return context === "console"
    ? { context, tabs: tabPriority.console.filter((id) => paths.includes(id)).sort(byOrder(paths)) }
    : {
        context,
        tabs: tabPriority.workspace.filter((id) => paths.includes(id)).sort(byOrder(paths)),
      };
}
const byOrder = (paths: readonly string[]) => (a: string, b: string) =>
  paths.indexOf(a) - paths.indexOf(b);

/** The default order: the first four pages this person can open. */
export const defaultTabs = (context: ConsoleContext, nodes: readonly NavNode[]): NavNode[] =>
  tabNodes(context, [], nodes);

/** 個人 also stands for 帳號安全: its tab stays selected on /security/**. */
export function tabHolds(node: NavNode, route: RoutePath): boolean {
  return (
    holds(node, route) ||
    (node.path === "/account" && (route === "/security" || route.startsWith("/security/")))
  );
}
