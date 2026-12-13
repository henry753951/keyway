import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "./hooks/use-media-query.js";
import { cn } from "./lib/utils.js";
import { InfoTip } from "./info-tip.js";
import { setSubPageInfo, useNavBarState } from "./nav-bar-state.js";
import { type } from "./tokens.js";
import { useDetailPane } from "./navigation/detail-pane.js";

/**
 * The sub-page a `SectionLayout` shows, and whether its title is visible: on phones the
 * sub-page's own large title names it; on wide screens only the tab or the split view's list
 * does, so the content has no title of its own.
 */
export const SubPage = createContext<{ title: string; wide: boolean } | null>(null);

/**
 * The top line of a section's sub-page (帳號安全 › 驗證器): its ⓘ (`info`) and its own
 * actions. An ⓘ always follows a visible title (docs/UI-PATTERNS.md §6), so:
 *
 * - phones (and pages outside a section): the ⓘ joins the page's title, wherever it is (the
 *   large title or the phone bar), and only the actions, if any, take a line here;
 * - tablets and desktops in a section: the sub-page's title shows here as a small heading, the
 *   ⓘ after it and the actions on the right.
 *
 * The actions (＋, ⋯) are the sub-page's page-level actions: on phones and tablets they join the
 * top bar's trailing buttons, like a page's own (DESIGN.md §7).
 *
 * With neither an explanation nor an action, only a given `title` renders, for screen readers.
 */
export function TabIntro({
  children,
  info = children,
  actions,
  title,
  className,
}: {
  /** An explanation, shown behind the ⓘ. */
  children?: ReactNode;
  info?: ReactNode;
  actions?: ReactNode;
  /** The sub-page's name; by default the section's current sub-page. */
  title?: string;
  className?: string;
}) {
  const page = useContext(SubPage);
  const pane = useDetailPane();
  const bar = useNavBarState();
  const barShell = useMediaQuery("(max-width: 1023.98px)");
  const inBar = barShell && bar.owned && bar.navActions?.isConnected ? bar.navActions : null;
  const name = title ?? page?.title ?? "這一頁";
  const ownHeading = Boolean(page?.wide) || !bar.owned || Boolean(bar.headerInfo);
  // Inside a section's pane (a page below a tab), the pane's heading already names the page:
  // the ⓘ and the actions join it.
  const setPaneInfo = pane?.setInfo;
  useLayoutEffect(() => {
    if (!setPaneInfo || !info) return;
    setPaneInfo({ label: name, content: info });
    return () => setPaneInfo(undefined);
  }, [setPaneInfo, info, name]);
  useLayoutEffect(() => {
    if (pane || ownHeading || !info) return;
    setSubPageInfo({ label: name, content: info });
    return () => setSubPageInfo(undefined);
  }, [pane, ownHeading, info, name]);
  // A given title is also the sub-page's heading for screen readers (a machine's tabs).
  const srHeading = title ? <h2 className="sr-only">{name}</h2> : null;
  if (pane) return actions && pane.actions ? createPortal(actions, pane.actions) : null;
  if (!info && !actions) return srHeading;
  if (ownHeading && (page?.wide || info))
    return (
      <div className={cn("mb-3 flex min-h-10 items-center justify-between gap-3", className)}>
        <h2 className={cn("min-w-0 font-semibold tracking-tight", type.barTitle)}>
          {name}
          {info && <InfoTip label={name}>{info}</InfoTip>}
        </h2>
        {actions && !inBar && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        {actions && inBar && createPortal(actions, inBar)}
      </div>
    );
  return (
    <>
      {srHeading}
      {actions && inBar && createPortal(actions, inBar)}
      {actions && !inBar && (
        <div className={cn("mb-3 flex min-h-10 items-center justify-end gap-2", className)}>
          {actions}
        </div>
      )}
    </>
  );
}
