import {
  forwardRef,
  useImperativeHandle,
  useRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "./lib/utils.js";
import { ScrollIndicator } from "./scroll-indicator.js";

/**
 * Every pane's top row (docs/UI-PATTERNS.md §4a): the same height in every pane, with a hairline
 * under it, so a sidebar's title, a list's search and a reader's actions line up across the
 * window (macOS Mail, iPadOS split view). 52 px: a 36 px control with 8 px above and below.
 * A list's active filter chips add a line under its search while filters are on.
 */
export const paneBar =
  "flex min-h-[3.25rem] shrink-0 items-center gap-2 border-b border-border px-4 pointer-coarse:min-h-14";

/**
 * Desktop panes side by side (from 1024 px, beside the Portal sidebar): they run the full height
 * of the window from one top edge, and only the panes scroll. No page title above them; the
 * first pane's bar carries it (`PageHeader layout="pane"`). `banner`: a strip across all panes.
 */
export function SplitPanes({
  columns,
  banner,
  children,
}: {
  /** The grid's columns, e.g. `grid-cols-[232px_minmax(300px,380px)_minmax(0,1fr)]`. */
  columns: string;
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-y-0 right-0 left-64 z-10 flex flex-col bg-background">
      {banner}
      <div className={cn("grid min-h-0 flex-1", columns)}>{children}</div>
    </div>
  );
}

type PaneProps = Omit<ComponentPropsWithoutRef<"section">, "children"> & {
  /**
   * `sidebar`: a list of places (mailboxes, folders) on the page's own grey. `content`: a list
   * or a reader, on the card surface.
   */
  tone?: "sidebar" | "content";
  /** The pane's top row (`paneBar`); omit when the content draws its own (a reader). */
  bar?: ReactNode;
  /** A second fixed row under the bar (a list's search under the page's title). */
  subBar?: ReactNode;
  /** The scrolling body, for a virtual list that scrolls in it. */
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
};

/**
 * One pane of `SplitPanes`: its bar, then a body that scrolls on its own. Sticky bars inside
 * (a toolbar, a reader's actions) bleed across this pane only (`data-bleed-area`).
 */
export const Pane = forwardRef<HTMLElement, PaneProps>(function Pane(
  { tone = "content", bar, subBar, bodyRef, className, children, ...rest },
  ref,
) {
  return (
    <section
      ref={ref}
      data-bleed-area=""
      className={cn(
        "flex min-h-0 min-w-0 flex-col border-r border-border outline-none last:border-r-0",
        tone === "sidebar" ? "bg-background" : "bg-card",
        className,
      )}
      {...rest}
    >
      {bar !== undefined && <div className={paneBar}>{bar}</div>}
      {subBar !== undefined && <div className={cn(paneBar, "border-b-0")}>{subBar}</div>}
      <PaneBody bodyRef={bodyRef} name={rest["aria-label"]}>
        {children}
      </PaneBody>
    </section>
  );
});

/**
 * The pane's scrolling body. Back returns it to where it was (lib/navigation), by the pane's
 * name; its indicator runs below the bars pinned in it (a reader's actions).
 */
function PaneBody({
  bodyRef,
  name,
  children,
}: {
  bodyRef?: Ref<HTMLDivElement>;
  name?: string;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  useImperativeHandle(bodyRef, () => body.current!, []);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={body}
        data-scroll-memory={name}
        className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
      <ScrollIndicator target={body} />
    </div>
  );
}

/** A pane with nothing chosen yet: an icon and one line, the hint as a small caption. */
export function PaneEmpty({
  icon,
  title,
  caption,
}: {
  icon: ReactNode;
  title: string;
  caption?: string;
}) {
  return (
    <div className="grid h-full place-items-center p-8">
      <div className="grid max-w-xs justify-items-center gap-1 text-center">
        <span
          aria-hidden
          className="mb-2 grid size-12 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6"
        >
          {icon}
        </span>
        <p className="text-[15px] font-medium text-muted-foreground">{title}</p>
        {caption && <p className="text-[12px] text-muted-foreground/80">{caption}</p>}
      </div>
    </div>
  );
}
