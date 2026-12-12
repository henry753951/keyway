import type { LucideIcon } from "lucide-react";

/**
 * The phone tab bar's model (DESIGN.md §7): four tabs the person chooses, then 「更多」. Each app
 * keeps the choice on the account (so the bar is right in the first frame) and passes it here.
 */
export const TAB_COUNT = 4;

export type TabItem = {
  /** A stable ID the account stores (Portal: the page's path). */
  id: string;
  href: string;
  /** The tab's short name (「個人」, 「信箱」). */
  label: string;
  /** The page's full name, for the rows under 更多 (「帳號安全」); `label` when unset. */
  title?: string;
  icon: LucideIcon;
  /**
   * Another site (說明文件): a real `target="_blank"` link the browser opens itself, so an
   * installed app (PWA) never replaces its own screen, even on long press or before scripts run.
   */
  external?: boolean;
};

/**
 * The bar's tabs: the person's choice (or none for the default), keeping only pages they can open
 * now, filled from `priority` so the bar always has four when there are four.
 */
export function pickTabs<T extends TabItem>(
  chosen: readonly string[] | undefined,
  priority: readonly string[],
  available: readonly T[],
  count = TAB_COUNT,
): T[] {
  const byId = new Map(available.map((item) => [item.id, item]));
  const allowed = new Set(priority);
  const tabs: T[] = [];
  for (const id of [...(chosen ?? []), ...priority]) {
    const item = byId.get(id);
    if (item && allowed.has(id) && !tabs.includes(item)) tabs.push(item);
    if (tabs.length === count) break;
  }
  return tabs;
}

/** Moves one item within a list (編輯分頁列: a drag, or ↑ ↓ on the handle). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * What to store after 編輯分頁列's 完成, given the bar it makes (`final`, already filled up from
 * the default order with `pickTabs`): `null` when nothing changed, `[]` (the default) when it is
 * the default or not full, else the IDs in order.
 */
export function tabsToSave(
  final: readonly TabItem[],
  current: readonly TabItem[],
  defaults: readonly TabItem[],
  count = TAB_COUNT,
): string[] | null {
  const same = (a: readonly TabItem[], b: readonly TabItem[]) =>
    a.length === b.length && a.every((item, index) => item.id === b[index]?.id);
  if (same(final, current)) return null;
  if (final.length < count || same(final, defaults)) return [];
  return final.map((item) => item.id);
}
