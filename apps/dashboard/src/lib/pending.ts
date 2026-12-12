/*
 * When a placeholder or spinner may appear. A load (or action) that ends within `delay` shows
 * nothing, so fast loads never flash. Once shown, it stays at least `minimum`, so it never
 * blinks on and straight off. Pure timing with no React: components drive it through
 * `usePendingPhase` (components/loading.tsx).
 */

/** Nothing appears for a load shorter than this. */
export const LOADING_DELAY_MS = 300;
/** A placeholder that did appear stays at least this long. */
export const LOADING_MIN_MS = 300;

export type PendingPhase = "idle" | "waiting" | "shown" | "holding";

/** Whether a placeholder (or a spinner) is on screen for this phase. */
export const placeholderVisible = (phase: PendingPhase) => phase === "shown" || phase === "holding";

type Timer = ReturnType<typeof setTimeout>;

export function createPendingGate({
  delay = LOADING_DELAY_MS,
  minimum = LOADING_MIN_MS,
  onChange,
  shownSince,
  setTimer = (run, ms) => setTimeout(run, ms),
  clearTimer = (timer) => clearTimeout(timer),
  now = () => Date.now(),
}: {
  delay?: number;
  minimum?: number;
  onChange: (phase: PendingPhase) => void;
  /** A placeholder handed over from another (already on screen since this time). */
  shownSince?: number;
  setTimer?: (run: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  now?: () => number;
}) {
  let phase: PendingPhase = shownSince === undefined ? "idle" : "shown";
  let timer: Timer | null = null;
  let shownAt = shownSince ?? 0;

  const go = (next: PendingPhase) => {
    if (next === phase) return;
    phase = next;
    onChange(next);
  };
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  return {
    phase: () => phase,
    set(pending: boolean) {
      if (pending) {
        if (phase === "idle") {
          go("waiting");
          timer = setTimer(() => {
            timer = null;
            shownAt = now();
            go("shown");
          }, delay);
        } else if (phase === "holding") {
          // Pending again before the hold ended: the placeholder simply stays.
          cancel();
          go("shown");
        }
        return;
      }
      if (phase === "waiting") {
        cancel();
        go("idle");
      } else if (phase === "shown") {
        const left = shownAt + minimum - now();
        if (left <= 0) return go("idle");
        go("holding");
        timer = setTimer(() => {
          timer = null;
          go("idle");
        }, left);
      }
    },
    dispose: cancel,
  };
}

/** Starts a load at once from a press, after a short dwell from a hover or keyboard focus. */
export const INTENT_HOVER_MS = 80;

/**
 * One link's intent. `prefetch` runs at most once per intent: a hover that turns into a press
 * does not fetch twice; leaving and coming back is a new intent (the loader dedupes it).
 */
export function createIntentGate(
  prefetch: () => void,
  {
    hoverDelay = INTENT_HOVER_MS,
    setTimer = (run, ms) => setTimeout(run, ms),
    clearTimer = (timer) => clearTimeout(timer),
  }: {
    hoverDelay?: number;
    setTimer?: (run: () => void, ms: number) => Timer;
    clearTimer?: (timer: Timer) => void;
  } = {},
) {
  let timer: Timer | null = null;
  let fired = false;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const fire = () => {
    cancel();
    if (fired) return;
    fired = true;
    prefetch();
  };
  return {
    hover() {
      if (fired || timer !== null) return;
      timer = setTimer(fire, hoverDelay);
    },
    leave() {
      cancel();
      fired = false;
    },
    press: fire,
    dispose: cancel,
  };
}
