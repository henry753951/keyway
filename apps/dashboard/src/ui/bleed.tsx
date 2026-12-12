import { useLayoutEffect, useRef, useState } from "react";
import { SCROLL_ROOT_ID } from "./lib/scroll-root.js";
import { cn } from "./lib/utils.js";

/**
 * A sticky bar's backdrop across the whole area it pins in (sidebar edge to window edge, or a
 * split view's pane), while the bar's contents stay on the page's column (docs/UI-PATTERNS.md §2). Put it first inside a
 * `relative` bar; it measures the bar against the scroll area and reaches out to both edges, so
 * scrolled content never shows un-blurred beside a column-wide bar.
 *
 * Inside a column marked `data-bleed-start` (a section's split-view detail beside its sub-page
 * list) it starts at that column's left edge instead, so it never covers the list.
 */
export function Bleed({ className }: { className?: string }) {
  const self = useRef<HTMLSpanElement>(null);
  const [edges, setEdges] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const node = self.current;
    const bar = node?.parentElement;
    if (!node || !bar) return;
    // The area the bar pins in: its nearest scrolling ancestor or a pane marked
    // `data-bleed-area` (a split view's column), else the app's scroll area.
    let root: HTMLElement | null = bar.parentElement;
    while (
      root &&
      !root.hasAttribute("data-bleed-area") &&
      !/(auto|scroll)/.test(getComputedStyle(root).overflowY)
    )
      root = root.parentElement;
    root ??= document.getElementById(SCROLL_ROOT_ID);
    if (!root) return;
    const area = root;
    // A column inside the area that the backdrop must not reach past on the left.
    const startAt = bar.closest<HTMLElement>("[data-bleed-start]");
    const start = startAt && area.contains(startAt) && startAt !== area ? startAt : null;
    const measure = () => {
      const box = bar.getBoundingClientRect();
      const areaBox = area.getBoundingClientRect();
      const from = start ? start.getBoundingClientRect().left : areaBox.left;
      const left = Math.round(from - box.left);
      // clientWidth leaves out the scrollbar gutter.
      const width = Math.max(0, Math.round(areaBox.left + area.clientWidth - from));
      setEdges((current) =>
        current?.left === left && current.width === width ? current : { left, width },
      );
    };
    measure();
    // A page still sliding in measures off by its slide; scrolling (when the bar matters)
    // measures again, once a frame.
    let frame = 0;
    const onScroll = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
    };
    const scroller = area.hasAttribute("data-bleed-area")
      ? document.getElementById(SCROLL_ROOT_ID)
      : area;
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    // …and once the page's entrance has ended (a slow device's too).
    const settle = [600, 1500].map((ms) => window.setTimeout(measure, ms));
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(area);
    observer?.observe(bar);
    if (start) observer?.observe(start);
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
      for (const timer of settle) window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <span
      ref={self}
      aria-hidden
      data-bleed=""
      // The scroll indicator runs below (or above) the bar (scroll-indicator.tsx).
      data-scroll-inset=""
      className={cn(
        "pointer-events-none absolute inset-y-0 -z-10 bg-background/90 backdrop-blur-xl backdrop-saturate-150",
        // Until measured (and without a scroll area): the bar's own width.
        !edges && "inset-x-0",
        className,
      )}
      style={edges ? { left: edges.left, width: edges.width } : undefined}
    />
  );
}
