/** Raise this revision to offer a revised tour again. */
export const ONBOARDING_VERSION = 3;

export type OnboardingOutcome = "COMPLETED" | "DISMISSED";
type Progress = { version: number; outcome: OnboardingOutcome } | null;

/** Shown on sign-in until the current revision has been finished or closed. */
export function onboardingView(progress: Progress, version = ONBOARDING_VERSION) {
  const current = progress && progress.version >= version ? progress : null;
  return {
    version,
    show: current === null,
    outcome: current ? (current.outcome === "COMPLETED" ? "completed" : "dismissed") : null,
  } as const;
}

/** A later close never turns a finished guide back into a dismissed one. */
export function nextOutcome(previous: Progress, outcome: OnboardingOutcome, version: number) {
  return previous?.version === version && previous.outcome === "COMPLETED" ? "COMPLETED" : outcome;
}
