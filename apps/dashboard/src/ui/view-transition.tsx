import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "./hooks/use-media-query.js";
import { cn } from "./lib/utils.js";
import { useNavigationMotion } from "./navigation/history.js";
import {
  STAGE_DURATION_MS,
  STAGE_EASING,
  stageKeyframes,
  stageMotion,
  type StageMotion,
  type StageView,
} from "./navigation/stage-motion.js";
import { pageWidth, type PageWidth } from "./tokens.js";

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * A stage: the place where one level's views replace each other (the shell's page, a section's
 * sub-page, a drill-in list and its item). `viewKey` names the view, `depth` how deep it is in
 * this stage (a list 0, its item 1). Whether and how a change plays is decided by one rule for
 * every stage (navigation/stage-motion.ts): forward, back, sibling rise, or still.
 *
 * Only the new view enters; the old one is removed at once, so rapid taps, a back during a
 * transition or an interrupted one can never leave a view stuck half-drawn. The entrance is a
 * Web Animation over the view's real (visible) style: server HTML and a cancelled or unstarted
 * animation show the view as it is, never transparent. A stage that mounts shows its view still.
 */
export function ViewTransition({
  viewKey,
  depth,
  children,
  viewportFixed = false,
  fill = false,
  width,
  className,
}: {
  viewKey: string;
  depth: number;
  children: ReactNode;
  /** A full-height reader or fixed panes: it fades instead of moving. */
  viewportFixed?: boolean;
  /**
   * Fills its parent's height (a pane): the view is a column at least that tall, so an empty
   * state can centre in it and is a view of the stage like any other.
   */
  fill?: boolean;
  /** The page's width (`pageWidth` tokens); unset keeps the parent's. */
  width?: PageWidth;
  className?: string;
}) {
  const motion = useStage(viewKey, depth);
  const view = useRef<HTMLDivElement>(null);
  usePlay(view, motion, viewportFixed);
  // No clipping here: pages may bleed into the shell's padding (full-width readers, save
  // bars). The shell's scroll area hides the sideways overflow of the slide instead.
  return (
    <div className={cn("relative min-w-0", fill && "h-full")}>
      <div
        key={viewKey}
        ref={view}
        // Narrow pages sit in the middle of the shell, not against its left.
        className={cn(
          "mx-auto w-full",
          fill && "flex min-h-full flex-col",
          width && pageWidth[width],
          className,
        )}
        data-view-key={viewKey}
        data-stage-motion={motion.kind}
      >
        {children}
      </div>
    </div>
  );
}

type StageState = { view: StageView; kind: StageMotion; id: number };

/**
 * The stage's last view and how its latest change plays. A new object on each change of view
 * (and only then), so the entrance runs once per change.
 */
export function useStage(viewKey: string, depth: number): StageState {
  const navigation = useNavigationMotion();
  const reduced = useMediaQuery(REDUCED_MOTION_QUERY);
  const [stage, setStage] = useState<StageState>(() => ({
    view: { key: viewKey, depth, seq: navigation.seq },
    kind: "still",
    id: 0,
  }));
  if (stage.view.key !== viewKey) {
    const kind = stageMotion(stage.view, { key: viewKey, depth }, navigation, { reduced });
    const next = { view: { key: viewKey, depth, seq: navigation.seq }, kind, id: stage.id + 1 };
    setStage(next);
    return next;
  }
  return stage;
}

/** Plays a stage's entrance on its view element, before the first paint of the new view. */
export function usePlay(
  view: React.RefObject<HTMLElement | null>,
  stage: StageState,
  fadeOnly = false,
) {
  useLayoutEffect(() => {
    const keyframes = stageKeyframes(stage.kind, fadeOnly);
    const element = view.current;
    if (!keyframes || !element || typeof element.animate !== "function") return;
    const animation = element.animate(keyframes, {
      duration: STAGE_DURATION_MS,
      easing: STAGE_EASING,
    });
    return () => animation.cancel();
    // Once per change of view: `stage` is a new object only then.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);
}
