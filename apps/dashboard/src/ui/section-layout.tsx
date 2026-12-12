import type { LucideIcon } from "lucide-react";
import { Bleed } from "./bleed.js";
import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMediaQuery } from "./hooks/use-media-query.js";
import { AppLink } from "./navigation/link.js";
import { appBack, currentEntryState, pushUrl } from "./navigation/history.js";
import { cn } from "./lib/utils.js";
import { SPLIT_QUERY } from "./navigation/breakpoints.js";
import type { Crumb } from "./breadcrumbs.js";
import { Section, Row, type RowTone } from "./list.js";
import { PageHeader, SectionCrumbs } from "./page-layout.js";
import { useRouteName, useRouteTrail } from "./navigation/route-chrome.js";
import { SubPage } from "./tab-intro.js";
import { ViewTransition } from "./view-transition.js";
import {
  CompactOverride,
  DetailPaneContext,
  type DetailPane,
  type PaneHeading,
} from "./navigation/detail-pane.js";
import type { NavInfo } from "./nav-bar-state.js";

export type SectionPage<T extends string> = {
  value: T;
  label: string;
  /** Each sub-page is a URL: deep links, a new tab, back and forward all work. */
  href: string;
  icon: LucideIcon;
  /**
   * The sub-page's state in a few words («2 把», 「已開啟」): the value on the right of the
   * phone list, and a second line under the label in the split view (iPadOS Settings).
   */
  summary?: ReactNode;
  tone?: RowTone;
  /** A count after the tab label (pending requests). */
  badge?: ReactNode;
  /** A `data-tour` anchor, on the tab and the row. */
  tour?: string;
};

/**
 * A page below the open tab (a machine's SSH 與終端機 › 可登入的人, an app's 存取 › 訪客名單):
 * `key` names it (its URL), `depth` is how far below the tab it sits (1 when opened from the tab).
 */
export type SectionBelow = { key: string; depth?: number };

/**
 * The `below` page at `pathname` for a tab at `tabHref` (/security/passkeys/<id>/rename under
 * /security/passkeys): the path names it, and its depth is how many segments it adds.
 */
export function belowPath(pathname: string, tabHref: string): SectionBelow {
  const rest = pathname.startsWith(`${tabHref}/`) ? pathname.slice(tabHref.length) : pathname;
  return { key: pathname, depth: Math.max(1, rest.split("/").filter(Boolean).length) };
}

/** The phone layout is a drill-in list below this width; tabs or a split view above it. */
export const DRILL_IN_QUERY = SPLIT_QUERY;

/**
 * A section with this many sub-pages or more is a split view on wide screens, like iPadOS
 * Settings (帳號安全, a machine, a member): a row of six or more tabs is a menu, not tabs.
 */
export const SPLIT_VIEW_PAGES = 6;

/**
 * A section with sub-pages (docs/UI-PATTERNS.md §4): 帳號安全, a machine, an app, a user…
 *
 * - **Phones (< 768 px)**: drill-in, like iOS Settings. The section's own URL shows its header
 *   and a grouped list of the sub-pages (icon, label, value, chevron); a sub-page slides in
 *   with a back link named after the section. Browser back pops.
 * - **Tablets and desktops**: a sticky tab row when there are a few sub-pages and every tab
 *   fits on one line; a split view with a sticky list of the sub-pages beside the content when
 *   there are many (`SPLIT_VIEW_PAGES`) or the tabs do not fit. Tabs never scroll sideways.
 *
 * `root` is the sub-page at the section's own URL. On phones, `phoneRoot` says what that URL
 * shows under the header: `"list"` (the list only; the root page is the overview on wider
 * screens), `"content"` (the root page is itself the list, e.g. a settings group),
 * `"list+content"` (the list, then the root page), or `"content+list"` (the root page, then
 * the list under `listCaption`: a machine's 概覽 is its usage and facts, then 管理). On wider
 * screens the split view's list is the only navigation, so the root page never repeats it.
 *
 * Render the section's pages as `children`; only they change between sub-pages, while the
 * header and the tabs stay mounted.
 *
 * **A page below a tab** (`below`; `value` stays the tab it was opened from): `children` is that
 * page, with its own `PageHeader` whose breadcrumbs end at it (the tab, any pages between, the
 * page). One rule at every width (DESIGN.md §7):
 * - phones: it is its own screen, sliding in over the tab, `‹ tab` in the nav bar;
 * - from `SPLIT_QUERY` up: it replaces only the content pane, like iPadOS Settings pushing a page
 *   in its detail column. The header and the tabs (or the split view's list) stay, the tab stays
 *   selected, and the page's header becomes the pane's heading: `‹ tab` over a small title.
 *   Back pops to the tab where it was scrolled; browser back works the same.
 */
export function SectionLayout<T extends string>({
  label,
  title,
  header,
  crumbs: given,
  pages,
  value,
  root,
  phoneRoot = "list+content",
  listCaption,
  onSelect,
  onPrefetch,
  phoneRows,
  below,
  children,
}: {
  /** Accessible name of the sub-page nav (「帳號安全頁面」). */
  label: string;
  /** The section's name: the phone back link of its sub-pages. */
  title: string;
  /** The section's PageHeader (root on phones; always on wider screens). */
  header: ReactNode;
  /**
   * Breadcrumbs up to and including the section: from the route table (`RouteTrailProvider`)
   * unless given (only outside a table).
   */
  crumbs?: Crumb[];
  pages: SectionPage<T>[];
  value: T;
  root: T;
  phoneRoot?: "list" | "content" | "list+content" | "content+list";
  /** The phone list's caption, with `"content+list"` (「管理」). */
  listCaption?: string;
  /** The section's own router; without it, the app's router opens `href`. */
  onSelect?: (value: T) => void;
  /** Hover or focus on a tab: warm its data so the switch shows no loading. */
  onPrefetch?: (value: T) => void;
  /**
   * Phones: rows after the sub-pages that open other sections (個人 lists 帳號安全, which is a
   * section of its own in the sidebar).
   */
  phoneRows?: ReactNode;
  /** `children` is a page below the tab `value` (see above). */
  below?: SectionBelow | null;
  children: ReactNode;
}) {
  const wide = useMediaQuery(DRILL_IN_QUERY);
  const belowDepth = below ? Math.max(1, below.depth ?? 1) : 0;
  const current = pages.find((page) => page.value === value);
  const rootPage = pages.find((page) => page.value === root);
  // The section names its root URL (a machine's name), so every page below it says so.
  useRouteName(rootPage?.href, title);
  const routeTrail = useRouteTrail();
  const crumbs = given ?? sectionCrumbs(routeTrail ?? [], rootPage?.href, title);
  const sectionHref = crumbs.at(-1)?.href;
  const pane = useDetailPaneState(
    sectionHref && current ? { href: sectionHref, tab: current.label } : undefined,
  );
  // What the sub-page's ⓘ follows (TabIntro): its large title on phones, a small heading else.
  const currentLabel = current?.label;
  const subPage = useMemo(
    () => (currentLabel ? { title: currentLabel, wide } : null),
    [currentLabel, wide],
  );
  const select = (page: SectionPage<T>) => (onSelect ? () => onSelect(page.value) : undefined);
  // Drill-in is a depth change: opening a sub-page pushes, so browser back (and the nav bar's
  // ‹) pops to the list, even when the section's router swaps pages in place.
  const open = (page: SectionPage<T>) =>
    onSelect
      ? () => {
          pushUrl(window.location.pathname + window.location.search, { inSection: true });
          onSelect(page.value);
        }
      : undefined;
  const up = (page: SectionPage<T>) =>
    onSelect
      ? () => {
          if (currentEntryState()?.inSection) appBack();
          else onSelect(page.value);
        }
      : undefined;

  if (!wide) {
    const atRoot = value === root || !current;
    // A page below a tab: its own screen, as deep below the section's list as it sits.
    if (below)
      return (
        <ViewTransition viewKey={`below/${below.key}`} depth={(atRoot ? 0 : 1) + belowDepth}>
          {children}
        </ViewTransition>
      );
    const list = pages.filter((page) => page.value !== root);
    const pageRows = [
      ...list.map((page) => (
        <Row
          key={page.value}
          icon={page.icon}
          label={page.label}
          value={page.summary}
          tone={page.tone}
          trailing={page.summary ? undefined : page.badge}
          href={page.href}
          onNavigate={open(page)}
          tour={page.tour ?? `tab-${page.value}`}
        />
      )),
      phoneRows,
    ];
    return (
      <ViewTransition viewKey={atRoot ? "section" : `page/${value}`} depth={atRoot ? 0 : 1}>
        {atRoot ? (
          <>
            {header}
            {phoneRoot === "content+list" ? (
              <>
                <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
                {(list.length > 0 || phoneRows) && (
                  <Section caption={listCaption} label={label} tour="section-pages">
                    {pageRows}
                  </Section>
                )}
              </>
            ) : (
              <>
                {phoneRoot !== "content" && (list.length > 0 || phoneRows) && (
                  <Section label={label} tour="section-pages">
                    {pageRows}
                  </Section>
                )}
                {phoneRoot !== "list" && (
                  <div className="mt-6">
                    <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <PageHeader
              title={current.label}
              phoneTitle="bar"
              breadcrumbs={[
                ...crumbs.slice(0, -1),
                {
                  label: title,
                  href: rootPage?.href ?? crumbs.at(-1)?.href ?? "/",
                  onNavigate: rootPage ? up(rootPage) : undefined,
                },
                { label: current.label, href: current.href },
              ]}
            />
            <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
          </>
        )}
      </ViewTransition>
    );
  }
  return (
    <WideSection label={label} pages={pages} value={value} select={select} onPrefetch={onPrefetch}>
      <SectionCrumbs.Provider value={crumbs}>
        <CompactOverride.Provider value={below ? pane.heading : null}>
          {header}
        </CompactOverride.Provider>
      </SectionCrumbs.Provider>
      {/* Every sub-page of the list or tabs is a sibling: each one rises the same way. A page
          below a tab slides in over it, inside the pane, and back out to it. */}
      <ViewTransition viewKey={below ? `below/${below.key}` : `page/${value}`} depth={belowDepth}>
        {below ? (
          <DetailPaneContext.Provider value={pane.value}>{children}</DetailPaneContext.Provider>
        ) : (
          // A section nested in another's pane (a token under 帳號安全 › 權杖) owns its tabs.
          <DetailPaneContext.Provider value={null}>
            <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
          </DetailPaneContext.Provider>
        )}
      </ViewTransition>
    </WideSection>
  );
}

/** The pane heading of a page below a tab, as its PageHeader and TabIntro report it. */
function useDetailPaneState(section?: { href: string; tab: string }): {
  value: DetailPane;
  heading: PaneHeading | null;
} {
  const [heading, setHeadingState] = useState<PaneHeading | null>(null);
  const [info, setInfo] = useState<NavInfo | undefined>(undefined);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  // A header re-renders with new crumb objects; only a changed target or title is a change.
  const setHeading = useCallback((next: PaneHeading | null) => {
    setHeadingState((current) =>
      current?.title === next?.title &&
      current?.back?.href === next?.back?.href &&
      current?.back?.label === next?.back?.label
        ? current
        : next,
    );
  }, []);
  const sectionHref = section?.href;
  const sectionTab = section?.tab;
  const value = useMemo<DetailPane>(
    () => ({
      setHeading,
      info,
      setInfo,
      actions,
      setActions,
      section: sectionHref && sectionTab ? { href: sectionHref, tab: sectionTab } : undefined,
    }),
    [setHeading, info, actions, sectionHref, sectionTab],
  );
  return { value, heading };
}

function WideSection<T extends string>({
  label,
  pages,
  value,
  select,
  onPrefetch,
  children,
}: {
  label: string;
  pages: SectionPage<T>[];
  value: T;
  select: (page: SectionPage<T>) => (() => void) | undefined;
  onPrefetch?: (value: T) => void;
  children: [ReactNode, ReactNode];
}) {
  const [header, content] = children;
  const id = useId();
  const reduced = useReducedMotion();
  const probe = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLUListElement>(null);
  const many = pages.length >= SPLIT_VIEW_PAGES;
  // Sub-pages that say their state get a wider list with a second line each (iPadOS Settings).
  const described = pages.some((page) => page.summary);
  const [fitsLine, setFits] = useState(true);
  const fits = fitsLine && !many;
  // Tabs only when every one fits on one line at this width; otherwise the split view.
  useLayoutEffect(() => {
    const box = probe.current;
    const row = measure.current;
    if (!box || !row) return;
    const check = () => setFits(row.scrollWidth <= box.clientWidth);
    check();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(check);
    observer.observe(box);
    return () => observer.disconnect();
  }, [pages.length]);
  const tabLink = (page: SectionPage<T>, className: string, leading?: ReactNode) => (
    <AppLink
      href={page.href}
      aria-current={page.value === value ? "page" : undefined}
      onNavigate={select(page)}
      onPointerEnter={() => onPrefetch?.(page.value)}
      onFocus={() => onPrefetch?.(page.value)}
      data-tour={page.tour ?? `tab-${page.value}`}
      className={className}
    >
      {leading}
      {page.label}
      {page.badge}
    </AppLink>
  );
  const tabClass =
    "inline-flex h-11 items-center gap-1.5 rounded-t-lg px-3 text-sm whitespace-nowrap transition-colors focus-inset focus-visible:bg-muted";
  return (
    <>
      {header}
      <div ref={probe} className="relative h-0" aria-hidden>
        <ul
          ref={measure}
          className="invisible absolute top-0 left-0 flex h-0 gap-1 overflow-hidden whitespace-nowrap"
        >
          {pages.map((page) => (
            <li key={page.value} className={cn(tabClass, "font-medium")}>
              {page.label}
              {page.badge}
            </li>
          ))}
        </ul>
      </div>
      {fits ? (
        <>
          <nav
            aria-label={label}
            data-tour="section-pages"
            className="sticky top-[var(--sticky-top)] isolate z-20 mb-5"
          >
            {/* Backdrop and hairline across the content area; the tabs stay on the column. */}
            <Bleed className="border-b border-border" />
            <ul className="flex gap-1">
              {pages.map((page) => {
                const active = page.value === value;
                return (
                  <li key={page.value} className="relative shrink-0">
                    {tabLink(
                      page,
                      cn(
                        tabClass,
                        active
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      ),
                    )}
                    {active && (
                      <m.span
                        layoutId={`section-tab-${id}`}
                        aria-hidden
                        className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary"
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 520, damping: 42 }
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
          {content}
        </>
      ) : (
        <div
          className={cn(
            "grid items-start gap-8",
            described
              ? "grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)]"
              : "grid-cols-[11rem_minmax(0,1fr)]",
          )}
        >
          <nav
            aria-label={label}
            data-tour="section-pages"
            // Back puts a long list where it was (navigation/scroll-memory).
            data-scroll-memory={`${label}:list`}
            className="sticky top-[calc(var(--sticky-top)+1rem)] max-h-[calc(100dvh-var(--sticky-top)-6rem)] overflow-y-auto overscroll-contain"
          >
            <ul className="grid gap-0.5">
              {pages.map((page) => {
                const Icon = page.icon;
                return (
                  <li key={page.value}>
                    <AppLink
                      href={page.href}
                      aria-current={page.value === value ? "page" : undefined}
                      onNavigate={select(page)}
                      onPointerEnter={() => onPrefetch?.(page.value)}
                      onFocus={() => onPrefetch?.(page.value)}
                      data-tour={page.tour ?? `tab-${page.value}`}
                      className={cn(
                        "group/item flex min-h-10 items-center gap-2.5 rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-inset focus-visible:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground",
                        page.summary && "py-2",
                      )}
                    >
                      <Icon
                        className={cn("size-4 shrink-0", page.summary && "self-start mt-0.5")}
                        aria-hidden
                      />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="flex items-center gap-1.5 text-foreground/90 group-aria-[current=page]/item:font-medium group-aria-[current=page]/item:text-accent-foreground">
                          {page.label}
                          {!page.summary && page.badge}
                        </span>
                        {page.summary && (
                          <span
                            className={cn(
                              "truncate text-[12px] leading-[1.35]",
                              page.tone === "warn"
                                ? "text-warning"
                                : page.tone === "bad"
                                  ? "text-destructive"
                                  : "text-muted-foreground",
                            )}
                          >
                            {page.summary}
                          </span>
                        )}
                      </span>
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </nav>
          {/* A sticky bar in a sub-page bleeds from here, never over the sub-page list. */}
          <div className="min-w-0" data-bleed-start="">
            {content}
          </div>
        </div>
      )}
    </>
  );
}

/** Adds each sub-page's icon from a map by value (a section whose tabs come from data). */
export function withIcons<T extends string, P extends Omit<SectionPage<T>, "icon">>(
  pages: P[],
  icons: Partial<Record<T, LucideIcon>>,
  fallback: LucideIcon,
): (P & { icon: LucideIcon })[] {
  return pages.map((page) => ({ ...page, icon: icons[page.value] ?? fallback }));
}

/** The route trail cut at the section's root page, the root titled by the section. */
function sectionCrumbs(trail: Crumb[], rootHref: string | undefined, title: string): Crumb[] {
  const path = (href: string) => href.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
  const index = rootHref ? trail.findIndex((crumb) => path(crumb.href) === path(rootHref)) : -1;
  if (index < 0) return trail;
  return [...trail.slice(0, index), { ...trail[index]!, label: title }];
}
