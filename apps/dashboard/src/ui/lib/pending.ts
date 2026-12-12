/*
 * When a placeholder may appear (DESIGN.md §6.1). A load that ends within `delay` never shows
 * one, so fast loads do not flash. Once shown, it stays at least `minimum`, so it never blinks
 * on and straight off. Pure timing, no React: `useDelayedPending` and the tests drive it.
 */

/** Nothing appears for a load shorter than this. */
export const LOADING_DELAY_MS = 300;
/** A placeholder that did appear stays at least this long. */
export const LOADING_MIN_MS = 300;

/**
 * - `idle`: nothing pending; show the content (or nothing).
 * - `waiting`: pending, under `delay`; show the real frame with an empty body.
 * - `shown`: pending past `delay`; show the placeholder.
 * - `holding`: done, but the placeholder has not had its `minimum` yet.
 */
export type PendingPhase = "idle" | "waiting" | "shown" | "holding";

export type PendingGateOptions = {
  delay?: number;
  minimum?: number;
  onChange: (phase: PendingPhase) => void;
  /** Start as `shown` since this time: a placeholder already on screen hands over to this one. */
  shownSince?: number;
  /** Injected for tests; defaults to the global timers and clock. */
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  now?: () => number;
};

export type PendingGate = {
  set: (pending: boolean) => void;
  phase: () => PendingPhase;
  dispose: () => void;
};

export const placeholderVisible = (phase: PendingPhase) => phase === "shown" || phase === "holding";

export function createPendingGate({
  delay = LOADING_DELAY_MS,
  minimum = LOADING_MIN_MS,
  onChange,
  shownSince,
  setTimer = (run, ms) => setTimeout(run, ms),
  clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  now = () => Date.now(),
}: PendingGateOptions): PendingGate {
  let phase: PendingPhase = shownSince === undefined ? "idle" : "shown";
  let timer: unknown = null;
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
    set(pending) {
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

export type IntentGate = {
  /** Pointer over or keyboard focus: prefetch if it stays `hoverDelay`. */
  hover: () => void;
  /** Pointer out or blur before the dwell ends. */
  leave: () => void;
  /** Pointer down, touch start, Enter: prefetch now. */
  press: () => void;
  dispose: () => void;
};

/**
 * One link's intent. `prefetch` runs at most once per intent: a hover that turns into a press
 * does not fetch twice; leaving and coming back is a new intent (the loader dedupes it).
 */
export function createIntentGate(
  prefetch: () => void,
  {
    hoverDelay = INTENT_HOVER_MS,
    setTimer = (run: () => void, ms: number): unknown => setTimeout(run, ms),
    clearTimer = (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  }: {
    hoverDelay?: number;
    setTimer?: (run: () => void, ms: number) => unknown;
    clearTimer?: (timer: unknown) => void;
  } = {},
): IntentGate {
  let timer: unknown = null;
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
