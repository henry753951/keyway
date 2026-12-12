import { useRef, type ComponentProps, type ReactNode } from "react";
import { cn } from "./lib/utils.js";
import { SCROLL_ROOT_ID } from "./lib/scroll-root.js";
import { ScrollIndicator } from "./scroll-indicator.js";

/**
 * The signed-in frame (DESIGN.md §7), the same in every app:
 *
 * - from 1024 px a fixed sidebar (`sidebar`, 256 px) beside the content;
 * - below it a top bar (`topBar`, usually `PhoneNavBar`) and the phone tab bar (`tabBar`);
 * - one scroll area (`#app-scroll`) between them: the bars sit outside it, so the content can
 *   never move them, and its indicator runs between the bars pinned in it (`ScrollIndicator`).
 *   It keeps iOS's rubber band (`overscroll-behavior-y: contain`, never `none`).
 * - `focus`: a ceremony fills the screen; the bars stay in place but inert and hidden from
 *   assistive technology (the ceremony covers them).
 *
 * Sticky bars in the content pin at `var(--sticky-top)`: 0 below 1024 px, under the desktop
 * compact title bar (3rem) above it. `children` go in `<main id="main-content">`.
 */
export function AppShell({
  sidebar,
  topBar,
  tabBar,
  focus = false,
  skipLabel = "跳到主要內容",
  sidebarLabel = "導覽",
  overlay,
  mainClassName,
  className,
  children,
  ...props
}: {
  sidebar?: ReactNode;
  topBar?: ReactNode;
  tabBar?: ReactNode;
  focus?: boolean;
  skipLabel?: string;
  /** The sidebar's accessible name. */
  sidebarLabel?: string;
  /** Drawn over the frame's edge (a mode cue along the top), outside the scroll area. */
  overlay?: ReactNode;
  /** The content column's padding and width (default: a centred 6xl column). */
  mainClassName?: string;
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<"div">, "children">) {
  const scrollArea = useRef<HTMLDivElement>(null);
  return (
    <div
      {...props}
      data-focus-layout={focus || undefined}
      className={cn(
        "relative flex h-dvh flex-col overflow-hidden",
        sidebar && "lg:grid lg:grid-cols-[256px_minmax(0,1fr)]",
        className,
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-marker focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
      >
        {skipLabel}
      </a>
      {overlay}
      {sidebar && (
        <aside
          aria-label={sidebarLabel}
          inert={focus}
          aria-hidden={focus || undefined}
          className="hidden h-dvh flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex"
        >
          {sidebar}
        </aside>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-dvh">
        {topBar && (
          <div inert={focus} aria-hidden={focus || undefined} className="contents">
            {topBar}
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollArea}
            id={SCROLL_ROOT_ID}
            className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none overscroll-y-contain [overflow-anchor:none] [--sticky-top:0px] lg:[--sticky-top:3rem]"
          >
            <main
              id="main-content"
              tabIndex={-1}
              className={cn(
                "mx-auto w-full max-w-6xl px-4 pt-5 pb-6 outline-none sm:px-6 lg:px-10 lg:py-9",
                mainClassName,
              )}
            >
              {children}
            </main>
          </div>
          <ScrollIndicator target={scrollArea} />
        </div>
      </div>
      {tabBar && (
        <div inert={focus} aria-hidden={focus || undefined} className="contents">
          {tabBar}
        </div>
      )}
    </div>
  );
}

/** The top bar's frame below 1024 px: sticky, under the status bar, a hairline below. */
export const topBarClass =
  "sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border bg-background px-4 pt-[env(safe-area-inset-top)] lg:hidden";
