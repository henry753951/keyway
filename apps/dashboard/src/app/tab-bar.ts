import type { TabBar, TabBarUpdate } from "@/api/contract";
import { holds, type ConsoleContext, type NavNode } from "./navigation";
import type { RoutePath } from "./routes";

/**
 * The phone tab bar (docs/UI-PATTERNS.md, 手機分頁列): four entries, then 更多. Each person may
 * choose the four per context; GET /me carries the choice. The API accepts only the IDs in
 * `tabPriority` (TabBar in the contract, so a list that drifts fails to compile).
 */
export type TabId<C extends ConsoleContext = ConsoleContext> = TabBar[C][number];
export const TAB_COUNT = 4;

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

export const isTabId = (context: ConsoleContext, path: string): path is TabId =>
  (tabPriority[context] as string[]).includes(path);

/** The pages of a context that may be tabs and that this person can open, in priority order. */
export function eligibleTabs(context: ConsoleContext, nodes: readonly NavNode[]): NavNode[] {
  const byPath = new Map(nodes.map((node) => [node.path as string, node]));
  return tabPriority[context].flatMap((path) => {
    const node = byPath.get(path);
    return node ? [node] : [];
  });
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
  const byPath = new Map(nodes.map((node) => [node.path as string, node]));
  const order = [...(chosen ?? []), ...tabPriority[context]];
  const tabs: NavNode[] = [];
  for (const path of order) {
    const node = byPath.get(path);
    if (node && isTabId(context, path) && !tabs.includes(node)) tabs.push(node);
    if (tabs.length === TAB_COUNT) break;
  }
  return tabs;
}

/** The default order: the first four pages this person can open. */
export const defaultTabs = (context: ConsoleContext, nodes: readonly NavNode[]): NavNode[] =>
  tabNodes(context, [], nodes);

/**
 * Whether two lists of tabs name the same pages in the same order. Compared by path: navTree
 * builds new node objects on every render.
 */
export const sameTabs = (a: readonly NavNode[], b: readonly NavNode[]) =>
  a.length === b.length && a.every((node, index) => node.path === b[index]!.path);

/**
 * The request that stores a context's tabs: four (in order), or none when they are the default
 * order, so later changes to the priority list still reach this person.
 */
export function tabBarUpdate(
  context: ConsoleContext,
  tabs: readonly NavNode[],
  nodes: readonly NavNode[],
): TabBarUpdate {
  const isDefault = sameTabs(tabs, defaultTabs(context, nodes));
  const paths = isDefault ? [] : tabs.map((node) => node.path);
  return { context, tabs: paths.filter((path) => isTabId(context, path)) } as TabBarUpdate;
}

/** 個人 also stands for 帳號安全: its tab stays selected on /security/**. */
export function tabHolds(node: NavNode, route: RoutePath): boolean {
  return (
    holds(node, route) ||
    (node.path === "/account" && (route === "/security" || route.startsWith("/security/")))
  );
}

/** Moves one item within a list (編輯分頁列: a drag, or ↑ ↓ on the handle). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
