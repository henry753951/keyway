import { ChevronLeft, X } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { cn } from "../lib/utils.js";
import {
  STAGE_DURATION_MS,
  STAGE_EASING,
  stageKeyframes,
  type StageMotion,
} from "./stage-motion.js";

/*
 * Drill-in inside one place that is not a page of its own: a sheet, a side panel, a dialog (an
 * editor's settings, the booking panel). Same motion as pages (stage-motion.ts): a page pushed
 * comes in from the right, back from the left, a replaced one rises; resetting shows still. These
 * pages are not history entries: browser back leaves the place that holds them, as it does for
 * a sheet. Each page keeps its scroll position while a deeper one is open.
 */

export type NavStack<P> = {
  /** Bottom to top; empty when nothing is open. */
  pages: readonly P[];
  top: P | undefined;
  /** How the latest change plays. */
  motion: StageMotion;
  /** Opens a page on top. */
  push: (page: P) => void;
  /** Pops the top page (the ‹). */
  back: () => void;
  /** Swaps the top page for another at the same depth. */
  replace: (page: P) => void;
  /** Shows these pages, e.g. a deep link or reopening at the root; still unless told. */
  reset: (pages: readonly P[], motion?: StageMotion) => void;
};

type StackState<P> = { pages: readonly P[]; motion: StageMotion };

export function useNavStack<P>(initial: readonly P[] = []): NavStack<P> {
  const [state, setState] = useState<StackState<P>>({ pages: initial, motion: "still" });
  const push = useCallback(
    (page: P) => setState((current) => ({ pages: [...current.pages, page], motion: "forward" })),
    [],
  );
  const back = useCallback(
    () =>
      setState((current) =>
        current.pages.length === 0
          ? current
          : { pages: current.pages.slice(0, -1), motion: "back" },
      ),
    [],
  );
  const replace = useCallback(
    (page: P) =>
      setState((current) => ({
        pages: [...current.pages.slice(0, -1), page],
        motion: current.pages.length === 0 ? "forward" : "sibling",
      })),
    [],
  );
  const reset = useCallback(
    (pages: readonly P[], motion: StageMotion = "still") => setState({ pages, motion }),
    [],
  );
  return useMemo(
    () => ({
      pages: state.pages,
      top: state.pages.at(-1),
      motion: state.motion,
      push,
      back,
      replace,
      reset,
    }),
    [state, push, back, replace, reset],
  );
}

/**
 * The top page of a stack (or `root` when it is empty), keyed by `pageKey`: it enters with the
 * stack's motion and the old page leaves at once. `scroller` is the element that scrolls the
 * pages (the panel or sheet); each page's position is kept and restored on back.
 */
export function StackStage({
  pageKey,
  motion,
  scroller,
  className,
  children,
}: {
  pageKey: string;
  motion: StageMotion;
  scroller?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const view = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const [shown, setShown] = useState({ key: pageKey, motion: "still" as StageMotion, id: 0 });
  if (shown.key !== pageKey) {
    // The page that leaves: where it was scrolled (scroll events are not needed for this).
    const top = scroller?.current?.scrollTop;
    if (top !== undefined) positions.current.set(shown.key, top);
    setShown({ key: pageKey, motion: reduced ? "still" : motion, id: shown.id + 1 });
  }
  useLayoutEffect(() => {
    const element = scroller?.current;
    if (element && shown.id > 0) {
      // Back: where it was. Forward or sideways: a page opens at its top.
      const top = shown.motion === "back" ? (positions.current.get(shown.key) ?? 0) : 0;
      element.scrollTop = top;
    }
    const keyframes = stageKeyframes(shown.motion);
    const target = view.current;
    if (!keyframes || !target || typeof target.animate !== "function") return;
    const animation = target.animate(keyframes, {
      duration: STAGE_DURATION_MS,
      easing: STAGE_EASING,
    });
    return () => animation.cancel();
    // Once per change of page.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  return (
    <div
      key={pageKey}
      ref={view}
      className={cn("w-full", className)}
      data-view-key={pageKey}
      data-stage-motion={shown.motion}
    >
      {children}
    </div>
  );
}

const spring = { type: "spring" as const, stiffness: 420, damping: 40, mass: 0.9 };

/**
 * A panel with drill-in pages (an editor's settings in its side panel or sheet): a bar whose
 * title turns into ‹ and the page's name, and pages that move like pages while the panel's height
 * follows. `pageTitle` null is the panel's own root.
 */
export function StackPanel({
  title,
  pageTitle,
  pageKey,
  motion,
  onBack,
  onClose,
  scroller,
  children,
}: {
  title: string;
  pageTitle: string | null;
  pageKey: string;
  motion: StageMotion;
  onBack: () => void;
  /** Shown in sheets; a desktop panel has its own toggle. */
  onClose?: () => void;
  /** The panel's scrolling element, so each page keeps its position. */
  scroller?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="sticky top-0 z-10 flex h-14 items-center gap-1 bg-inherit">
        {pageTitle && (
          <button
            type="button"
            onClick={onBack}
            aria-label={`返回${title}`}
            className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full text-(--link) active:opacity-60"
          >
            <ChevronLeft className="size-6" aria-hidden />
          </button>
        )}
        <h2
          className={cn("min-w-0 flex-1 truncate text-[17px] font-semibold", !pageTitle && "px-1")}
        >
          {pageTitle ?? title}
        </h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="-mr-1 grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground active:opacity-60"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <AutoHeight>
        <StackStage pageKey={pageKey} motion={motion} scroller={scroller}>
          {children}
        </StackStage>
      </AutoHeight>
    </div>
  );
}

/**
 * Follows its content's height with a spring, so switching pages resizes smoothly. `disabled`
 * (a full-height panel) leaves the height to the layout.
 */
export function AutoHeight({
  disabled = false,
  className,
  children,
}: {
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const element = inner.current;
    if (disabled || !element || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [disabled]);
  if (disabled) return <div className={className}>{children}</div>;
  return (
    <m.div
      initial={false}
      animate={{ height }}
      transition={reduced ? { duration: 0 } : spring}
      // Clip the sliding pages sideways; the padding keeps rounded rows clear of the clip.
      className={cn("-mx-1 overflow-hidden px-1", className)}
    >
      <div ref={inner} className="relative pb-1">
        {children}
      </div>
    </m.div>
  );
}
