/**
 * Press-and-hold confirmation for deletions that take other data with them (README
 * "Confirmations"), kept pure so the timing rules are testable. Same rules as the website.
 */
export type HoldState = {
  phase: "idle" | "holding" | "confirmed";
  startedAt: number | null;
  /** Released before the hold completed; the UI says nothing was deleted. */
  releasedEarly: boolean;
};

export type HoldEvent =
  | { type: "press"; at: number }
  | { type: "release"; at: number }
  | { type: "elapse"; at: number }
  | { type: "reset" };

export const holdDuration = 1000;
export const initialHold: HoldState = { phase: "idle", startedAt: null, releasedEarly: false };

export function holdStep(state: HoldState, event: HoldEvent, duration = holdDuration): HoldState {
  if (event.type === "reset") return initialHold;
  if (state.phase === "confirmed") return state;
  if (event.type === "press")
    return state.phase === "holding"
      ? state
      : { phase: "holding", startedAt: event.at, releasedEarly: false };
  if (state.phase !== "holding" || state.startedAt === null) return state;
  if (event.at - state.startedAt >= duration)
    return { phase: "confirmed", startedAt: state.startedAt, releasedEarly: false };
  // A timer firing early (throttled tab) keeps holding; a release cancels.
  return event.type === "release" ? { ...initialHold, releasedEarly: true } : state;
}
