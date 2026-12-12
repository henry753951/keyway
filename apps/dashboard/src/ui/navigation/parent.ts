/**
 * The phone's back link (docs/UI-PATTERNS.md §5a): every page below another gets one, from the
 * same rule. A page's trail (its header's breadcrumbs, else the shell's) names its parent, the
 * crumb before its own; a context's home (我的工作區, 管理主控台) is never a parent, since
 * those are the tab bar's roots, not pages to go back to.
 */
export const HOME_PATHS: ReadonlySet<string> = new Set(["/", "/admin"]);

export function parentOf<C extends { href: string }>(trail: readonly C[] | undefined) {
  const parent = trail?.at(-2);
  return parent && !HOME_PATHS.has(parent.href) ? parent : undefined;
}
