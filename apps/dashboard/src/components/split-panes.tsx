import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

/**
 * From 1024 px a page with a list and a reader beside it (收件匣, 公告) is two fixed panes: only
 * the panes scroll, and the page itself never does. Below it the same page is one list that
 * drills into the reader. One query for both, so a stage and the shell agree on the width.
 */
export const PANES_QUERY = "(min-width: 1024px)";

/** The bar every pane starts with, so the bars of both panes line up. */
export const paneBar = "flex h-[52px] shrink-0 items-center gap-2 px-4";

/** `columns`: a grid-template-columns class for the panes, e.g. "grid-cols-[18rem_minmax(0,1fr)]". */
export function SplitPanes({ columns, children }: { columns: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid h-[calc(100dvh-var(--sticky-top,0px))] min-h-0 items-stretch overflow-hidden",
        columns,
      )}
    >
      {children}
    </div>
  );
}

/**
 * One pane: its bar (and an optional second bar, e.g. a toolbar), then a body that scrolls. The
 * body is a scroll memory of its own (`data-scroll-memory`), so Back returns to its position.
 */
export function Pane({
  "aria-label": label,
  bar,
  subBar,
  bodyRef,
  children,
  className,
}: {
  "aria-label": string;
  bar?: ReactNode;
  subBar?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-h-0 min-w-0 flex-col border-border/70 [&:first-child]:border-r",
        className,
      )}
    >
      {bar && <div className="shrink-0">{bar}</div>}
      {subBar && <div className="shrink-0">{subBar}</div>}
      <div
        ref={bodyRef}
        data-scroll-memory={label}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
    </section>
  );
}

/** Nothing chosen in a reader pane: an icon and one line, centred. */
export function PaneEmpty({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div className="grid h-full min-h-64 place-items-center px-6 text-center text-muted-foreground">
      <div>
        <div className="mx-auto mb-3 size-8 opacity-50 [&_svg]:size-8" aria-hidden>
          {icon}
        </div>
        <p className="text-[15px]">{title}</p>
      </div>
    </div>
  );
}
