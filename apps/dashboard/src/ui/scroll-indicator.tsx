import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "./lib/utils.js";

/**
 * The scroll indicator of the shell's content area and of split-view panes (docs/UI-PATTERNS.md
 * §5a). Like iOS's scroll indicator insets, it runs only between the bars pinned at the top and
 * bottom edges: a sticky bar (anything marked `data-scroll-inset`, which every `Bleed` backdrop
 * is) never has the indicator running under it, while content still passes under the bar.
 *
 * The scroller hides its own scrollbar (`no-scrollbar`); this draws one in its place:
 * - classic scrollbars (Windows, Linux, "always show" on macOS): always shown, draggable, a
 *   click beside the thumb pages up or down;
 * - overlay scrollbars (macOS, iOS, Android): shown while scrolling or hovered, then fades.
 */
export function ScrollIndicator({ target }: { target: RefObject<HTMLElement | null> }) {
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const [classic] = useState(classicScrollbars);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const scroller = target.current;
    const rail = track.current;
    const bar = thumb.current;
    if (!scroller || !rail || !bar) return;
    let frame = 0;
    let fade = 0;
    let bars: HTMLElement[] = [];
    let stale = true;

    const collect = () => {
      stale = false;
      // Bars in this scroller, not in a scroller nested inside it.
      bars = [...scroller.querySelectorAll<HTMLElement>("[data-scroll-inset]")].filter(
        (element) => nearestScroller(element, scroller) === scroller,
      );
    };
    const draw = () => {
      frame = 0;
      if (stale) collect();
      const view = scroller.getBoundingClientRect();
      const inset = edgeInsets(
        view.top,
        view.top + scroller.clientHeight,
        bars.filter(isShown).map((element) => element.getBoundingClientRect()),
      );
      rail.style.top = `${inset.top}px`;
      rail.style.bottom = `${scroller.offsetHeight - scroller.clientHeight + inset.bottom}px`;
      const geometry = thumbGeometry({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        // The rail's padding (py-0.5) keeps the thumb off the bars.
        trackLength: scroller.clientHeight - inset.top - inset.bottom - 4,
      });
      rail.hidden = !geometry;
      if (!geometry) return;
      bar.style.height = `${geometry.length}px`;
      bar.style.transform = `translateY(${geometry.offset}px)`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const onScroll = () => {
      schedule();
      setActive(true);
      window.clearTimeout(fade);
      fade = window.setTimeout(() => setActive(false), 900);
    };

    rail.hidden = true;
    draw();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const resized = new ResizeObserver(schedule);
    resized.observe(scroller);
    for (const child of scroller.children) resized.observe(child);
    // Pages come and go (and bars with them); a bar is set aside or brought back (`inert`).
    const changed = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) stale = true;
      for (const child of scroller.children) resized.observe(child);
      schedule();
    });
    changed.observe(scroller, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["inert", "hidden"],
    });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      resized.disconnect();
      changed.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(fade);
    };
  }, [target]);

  /** Dragging the thumb moves the content by the same share of its length. */
  function onThumbDown(event: React.PointerEvent<HTMLDivElement>) {
    const scroller = target.current;
    const rail = track.current;
    if (!scroller || !rail || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const bar = event.currentTarget;
    bar.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startTop = scroller.scrollTop;
    const span = rail.clientHeight - 4 - bar.offsetHeight;
    const range = scroller.scrollHeight - scroller.clientHeight;
    const move = (moved: PointerEvent) => {
      if (span > 0) scroller.scrollTop = startTop + ((moved.clientY - startY) * range) / span;
    };
    const up = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  }

  /** A click beside the thumb pages towards it, as a classic scrollbar's track does. */
  function onTrackDown(event: React.PointerEvent<HTMLDivElement>) {
    const scroller = target.current;
    const bar = thumb.current;
    if (!scroller || !bar || event.button !== 0) return;
    const above = event.clientY < bar.getBoundingClientRect().top;
    scroller.scrollBy({ top: (above ? -1 : 1) * scroller.clientHeight * 0.9 });
  }

  return (
    <div
      ref={track}
      aria-hidden
      onPointerDown={classic ? onTrackDown : undefined}
      className={cn(
        "group/indicator absolute right-0 z-40 w-3 py-0.5 select-none touch-none",
        // Touch: shown, never grabbed (a finger scrolls the content).
        "pointer-coarse:pointer-events-none",
      )}
    >
      <div
        ref={thumb}
        onPointerDown={onThumbDown}
        className={cn(
          "ml-auto mr-0.5 w-1.5 rounded-full bg-foreground/30 transition-[opacity,width,background-color] duration-300 group-hover/indicator:w-2 group-hover/indicator:bg-foreground/45 motion-reduce:transition-none forced-colors:bg-[CanvasText]",
          classic || active ? "opacity-100" : "opacity-0 group-hover/indicator:opacity-100",
        )}
      />
    </div>
  );
}

type Edge = { top: number; bottom: number };

/**
 * How far the bars pinned at each edge reach in: the stack of bars that starts at the top edge
 * (each touching the one before), and the same from the bottom. A bar in the middle of the page,
 * not pinned yet, counts for neither.
 */
export function edgeInsets(viewTop: number, viewBottom: number, bars: readonly Edge[]): Edge {
  const pinned = bars.filter((bar) => bar.bottom > bar.top);
  let top = viewTop;
  for (const bar of [...pinned].sort((a, b) => a.top - b.top))
    if (bar.top <= top + 1 && bar.bottom > top) top = Math.min(bar.bottom, viewBottom);
  let bottom = viewBottom;
  for (const bar of [...pinned].sort((a, b) => b.bottom - a.bottom))
    if (bar.bottom >= bottom - 1 && bar.top < bottom) bottom = Math.max(bar.top, top);
  return { top: Math.round(top - viewTop), bottom: Math.round(viewBottom - bottom) };
}

/** The thumb's length and offset in the track, or null when the content fits (no indicator). */
export function thumbGeometry({
  scrollTop,
  scrollHeight,
  clientHeight,
  trackLength,
}: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  trackLength: number;
}): { length: number; offset: number } | null {
  const range = scrollHeight - clientHeight;
  if (range <= 1 || trackLength <= 0) return null;
  const length = Math.min(trackLength, Math.max(32, (trackLength * clientHeight) / scrollHeight));
  const share = Math.min(1, Math.max(0, scrollTop / range));
  return { length: Math.round(length), offset: Math.round(share * (trackLength - length)) };
}

/**
 * A bar that is there: rendered and not set aside (`inert`, as the desktop compact title is
 * until the large title scrolls away). Opacity is left out: a bar fading in already counts.
 */
const isShown = (element: HTMLElement) =>
  element.getClientRects().length > 0 && !element.closest("[inert]");

function nearestScroller(element: HTMLElement, root: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node === root) return root;
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/** Whether this system's scrollbars take room (classic) or float over the content (overlay). */
function classicScrollbars(): boolean {
  if (typeof document === "undefined") return false;
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;top:-999px;width:100px;height:100px;overflow:scroll";
  document.body.appendChild(probe);
  const classic = probe.offsetWidth - probe.clientWidth > 0;
  probe.remove();
  return classic;
}
