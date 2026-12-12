import { m, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { cn } from "./lib/utils.js";
import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";

/*
 * The one enter and exit every full-screen focus view shares (ceremonies, 開始使用, 新增應用,
 * signing and approval steps), so none of them pops in or vanishes.
 *
 * - Enter: a quick ease from slightly smaller and transparent (260 ms, CSS). `fade` drops the
 *   scale for screens whose content has its own choreography (the ceremony stage rises and
 *   staggers its parts).
 * - Exit: the reverse. Screens leave by unmounting from many places, so the screen leaves a
 *   still copy of itself (inert, untouchable) that fades out over the page.
 * - One focus screen replacing another (a step that opens a signing step, a route ceremony
 *   that leads to the next): the new one fades in over the old, which stays opaque until it
 *   is covered, so the page underneath never flashes.
 * - Reduced motion: a short fade.
 *
 * Only opacity and transform move; the screen takes input from its first frame, and the
 * animation runs on mount only, never on a re-render.
 */

const exitMs = 180;
const swapMs = 260;

/** Focus screens on screen now, and copies of ones still fading out. */
let live = 0;
let leaving = 0;

/** Leaves a still copy of `element` that fades out, or that a new focus screen covers. */
function leaveCopy(element: HTMLElement, reduced: boolean) {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.removeAttribute("role");
  copy.removeAttribute("id");
  for (const node of copy.querySelectorAll("[role], [id], [data-tour]")) {
    node.removeAttribute("role");
    node.removeAttribute("id");
    node.removeAttribute("data-tour");
  }
  copy.style.pointerEvents = "none";
  copy.style.zIndex = "39";
  const scrollTop = element.scrollTop;
  // After this commit, before paint. A screen still in the document was only re-run (StrictMode),
  // not removed; one that mounted in its place covers the copy instead of letting it fade.
  queueMicrotask(() => {
    if (element.isConnected) return;
    document.body.append(copy);
    copy.scrollTop = scrollTop;
    leaving += 1;
    const done = () => {
      copy.remove();
      leaving -= 1;
    };
    if (live > 0) return void window.setTimeout(done, swapMs);
    const frames = reduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.985)" },
        ];
    copy
      .animate(frames, { duration: reduced ? 120 : exitMs, easing: "ease-in", fill: "forwards" })
      .finished.then(done, done);
  });
}

export type FocusScreenProps = HTMLMotionProps<"div"> & {
  /** Opacity only: the content brings its own entrance (the ceremony stage). */
  fade?: boolean;
};

/**
 * A full-screen focus view's outer layer (fixed, opaque, its own scroll). Pass layout classes
 * as usual; `asChild` hosts (Radix Dialog.Content) can render it as their element.
 */
export const FocusScreen = forwardRef<HTMLDivElement, FocusScreenProps>(function FocusScreen(
  { fade = false, style, className, ...props },
  forwarded,
) {
  const reduced = Boolean(useReducedMotion());
  const own = useRef<HTMLDivElement | null>(null);
  // Decided once, at mount: covering another focus screen, or entering from the page.
  const [swap] = useState(() => live > 0 || leaving > 0);
  const still = reduced || fade || swap;

  const reducedNow = useRef(reduced);
  useEffect(() => {
    reducedNow.current = reduced;
  }, [reduced]);
  // Layout cleanup: the screen is still in the document, so its copy can take its place.
  useLayoutEffect(() => {
    live += 1;
    return () => {
      live -= 1;
      if (own.current?.isConnected) leaveCopy(own.current, reducedNow.current);
    };
  }, []);

  return (
    <m.div
      ref={(node) => {
        own.current = node;
        if (typeof forwarded === "function") forwarded(node);
        else if (forwarded) forwarded.current = node;
      }}
      style={style}
      {...props}
      // A CSS entrance: it plays from server-rendered HTML too, so the screen is never sent
      // transparent waiting for JavaScript. Reduced motion makes it instant (styles/base.css).
      className={cn(still ? "hsl-fade" : "hsl-focus-in", className)}
    />
  );
});
