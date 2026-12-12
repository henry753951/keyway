import type { NavigationMotion } from "./history.js";

/**
 * How one stage (a place where views replace each other: the shell's page, a section's content,
 * a drill-in level) shows a change of view. One rule for every level of every app:
 *
 * - **forward**: deeper (a list's item opened): the new view comes in from the right.
 * - **back**: shallower (the app's ‹, a breadcrumb, after deleting): from the left.
 * - **sibling**: another view at the same depth (a tab, another item in a split view's list, a
 *   parameter of the same level): it rises in place. Every item of one list moves the same way.
 * - **still**: shown as it is. The first page of a load (server HTML, never transparent); a
 *   page the browser brought back itself (its back/forward buttons, the iOS/Android edge swipe:
 *   the system already showed its own transition, or none); reduced motion; and any change that
 *   no navigation caused (data arriving, a rename, the window crossing a breakpoint).
 *
 * Only the stage whose own view changed animates. A stage that mounts is never animated: it is
 * part of a view that is already coming in (or the first page), so nested levels never play twice.
 */
export type StageMotion = "forward" | "back" | "sibling" | "still";

/** What a stage showed last: its view, the view's depth, and the navigation that showed it. */
export type StageView = { key: string; depth: number; seq: number };

/**
 * A view change counts as the result of a navigation only this long after it was announced.
 * Long enough for a router that loads data before it renders (TanStack's loaders, a lazy chunk);
 * a change later than that is something else (data, a rename) and stays still.
 */
export const NAVIGATION_FRESH_MS = 2500;

export function stageMotion(
  previous: StageView,
  next: { key: string; depth: number },
  navigation: NavigationMotion,
  options: { reduced?: boolean; now?: number } = {},
): StageMotion {
  if (options.reduced) return "still";
  if (navigation.kind === "initial" || !navigation.animate) return "still";
  // This stage already changed for this navigation (or mounted after it): not caused by it.
  if (navigation.seq <= previous.seq) return "still";
  const now = options.now ?? performance.now();
  if (now - navigation.at > NAVIGATION_FRESH_MS) return "still";
  const step = Math.sign(next.depth - previous.depth);
  if (step > 0) return "forward";
  if (step < 0) return "back";
  // Same depth: the app's own back through history still reads as going back.
  if (navigation.kind === "traverse" && navigation.direction < 0) return "back";
  if (navigation.kind === "traverse" && navigation.direction > 0) return "forward";
  return "sibling";
}

/** One duration and curve for every stage (DESIGN.md §4.7). */
export const STAGE_DURATION_MS = 260;
export const STAGE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * The first frame of each motion; every motion ends at the view's own resting style. Played with
 * the Web Animations API, so the view's real style is always visible: an animation that is
 * cancelled, interrupted or never starts (a background tab, a slow device, script not yet
 * loaded) leaves the view fully drawn, never transparent or offset.
 */
export function stageKeyframes(motion: StageMotion, fadeOnly = false): Keyframe[] | null {
  if (motion === "still") return null;
  if (fadeOnly) return [{ opacity: 0 }, { opacity: 1 }];
  const from =
    motion === "forward"
      ? "translate3d(28px, 0, 0)"
      : motion === "back"
        ? "translate3d(-28px, 0, 0)"
        : "translate3d(0, 8px, 0)";
  return [
    { opacity: 0, transform: from },
    { opacity: 1, transform: "none" },
  ];
}
