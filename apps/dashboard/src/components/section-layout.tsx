import type { LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { AppLink } from "@/lib/navigate";
import { appBack, pushUrl } from "@/lib/navigation/history";
import { cn } from "@/lib/utils";
import type { Crumb } from "./breadcrumbs";
import { InsetGroup, Row, type RowTone } from "./inset-group";
import { PageHeader, SectionCrumbs } from "./page-layout";
import { SubPage } from "./tab-intro";
import { ViewTransition } from "./view-transition";

export type SectionPage<T extends string> = {
  value: T;
  label: string;
  /** Each sub-page is a URL: deep links, a new tab, back and forward all work. */
  href: string;
  icon: LucideIcon;
  /** The phone list's value on the right: a few words («2 把», 「已開啟」). */
  summary?: ReactNode;
  tone?: RowTone;
  /** A count after the tab label (pending requests). */
  badge?: ReactNode;
};

/** The phone layout is a drill-in list below this width; tabs or a split view above it. */
export const DRILL_IN_QUERY = "(min-width: 768px)";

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
 * screens), `"content"` (the root page is itself the list, e.g. a settings group), or
 * `"list+content"` (the list, then the root page, e.g. a machine's overview).
 *
 * Render the section's pages as `children`; only they change between sub-pages, while the
 * header and the tabs stay mounted.
 */
export function SectionLayout<T extends string>({
  label,
  title,
  header,
  crumbs,
  pages,
  value,
  root,
  phoneRoot = "list+content",
  onSelect,
  onPrefetch,
  children,
}: {
  /** Accessible name of the sub-page nav (「帳號安全頁面」). */
  label: string;
  /** The section's name: the phone back link of its sub-pages. */
  title: string;
  /** The section's PageHeader (root on phones; always on wider screens). */
  header: ReactNode;
  /** Breadcrumbs up to and including the section. */
  crumbs: Crumb[];
  pages: SectionPage<T>[];
  value: T;
  root: T;
  phoneRoot?: "list" | "content" | "list+content";
  /** The section's own router; without it, the app's router opens `href`. */
  onSelect?: (value: T) => void;
  /** Hover or focus on a tab: warm its data so the switch shows no loading. */
  onPrefetch?: (value: T) => void;
  children: ReactNode;
}) {
  const wide = useMediaQuery(DRILL_IN_QUERY);
  const current = pages.find((page) => page.value === value);
  const rootPage = pages.find((page) => page.value === root);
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
          if (window.history.state?.inSection) appBack();
          else onSelect(page.value);
        }
      : undefined;

  if (!wide) {
    const atRoot = value === root || !current;
    const list = pages.filter((page) => page.value !== root);
    return (
      <ViewTransition viewKey={atRoot ? "section" : `page/${value}`} depth={atRoot ? 0 : 1}>
        {atRoot ? (
          <>
            {header}
            {phoneRoot !== "content" && list.length > 0 && (
              <InsetGroup label={label}>
                {list.map((page) => (
                  <Row
                    key={page.value}
                    icon={page.icon}
                    label={page.label}
                    value={page.summary}
                    tone={page.tone}
                    trailing={page.summary ? undefined : page.badge}
                    href={page.href}
                    onNavigate={open(page)}
                  />
                ))}
              </InsetGroup>
            )}
            {phoneRoot !== "list" && (
              <div className="mt-7">
                <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
              </div>
            )}
          </>
        ) : (
          <>
            <PageHeader
              title={current.label}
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
      <SectionCrumbs.Provider value={crumbs}>{header}</SectionCrumbs.Provider>
      <SubPage.Provider value={subPage}>{children}</SubPage.Provider>
    </WideSection>
  );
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

      className={className}
    >
      {leading}
      {page.label}
      {page.badge}
    </AppLink>
  );
  const tabClass =
    "inline-flex h-11 items-center gap-1.5 rounded-t-lg px-3 text-sm whitespace-nowrap transition-colors focus-visible:bg-muted focus-visible:outline-none";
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
            data-scroll-inset
            className="sticky top-[var(--sticky-top)] z-20 mb-6 overflow-hidden bg-background"
          >
            <ul className="flex gap-1 border-b border-border">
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
        <div className="grid grid-cols-[11rem_minmax(0,1fr)] items-start gap-8">
          <nav
            aria-label={label}
            className="sticky top-[calc(var(--sticky-top)+1rem)] max-h-[calc(100dvh-var(--sticky-top)-6rem)] overflow-y-auto overscroll-contain"
          >
            <ul className="grid gap-0.5">
              {pages.map((page) => {
                const Icon = page.icon;
                return (
                  <li key={page.value}>
                    {tabLink(
                      page,
                      "flex min-h-10 items-center gap-2.5 rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted focus-visible:outline-none aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground",
                      <Icon className="size-4 shrink-0" aria-hidden />,
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="min-w-0">{content}</div>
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
