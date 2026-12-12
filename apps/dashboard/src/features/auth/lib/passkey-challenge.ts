import { useEffect, useState } from "react";

/**
 * Server challenges live two minutes (`expiresAt` in the API) and each ceremony may take up to
 * its 60-second `timeout`, plus the verify request. A challenge is handed to a new ceremony
 * only while at least that much of its life is left.
 */
export const CHALLENGE_LIFETIME_MS = 120_000;
const CEREMONY_BUDGET_MS = 70_000;
export const CHALLENGE_USABLE_MS = CHALLENGE_LIFETIME_MS - CEREMONY_BUDGET_MS;

type Held<T> = { issued: T; at: number };

/**
 * Keeps one fresh, unused server challenge ready so a click can call
 * `navigator.credentials.get()` straight away: WebKit only shows the Passkey sheet while the
 * click's user activation lasts, and awaiting a network request first can lose it.
 *
 * Each challenge is still used by at most one ceremony: `take()` hands it over and forgets it,
 * and the server consumes it on verify. An unused one simply expires.
 */
export function createChallengeCache<T>(
  fetchChallenge: () => Promise<T>,
  now: () => number = Date.now,
) {
  let held: Held<T> | null = null;
  let inflight: Promise<void> | null = null;
  let generation = 0;

  const fresh = () => held !== null && now() - held.at < CHALLENGE_USABLE_MS;

  return {
    /** The ready challenge, removed from the cache; null when none is fresh. */
    take(): T | null {
      const ready = fresh() ? held : null;
      held = null;
      return ready?.issued ?? null;
    },
    /** Whether a fresh challenge is ready right now. */
    ready: fresh,
    /** Fetches a challenge unless a fresh one is ready or already on its way. */
    prime(): Promise<void> {
      if (fresh()) return Promise.resolve();
      if (inflight) return inflight;
      const round = generation;
      const requestedAt = now();
      inflight = fetchChallenge()
        .then((issued) => {
          // Measured from the request, so a slow response never looks fresher than it is.
          if (round === generation) held = { issued, at: requestedAt };
        })
        .catch(() => undefined)
        .finally(() => {
          if (round === generation) inflight = null;
        });
      return inflight;
    },
    /** Drops whatever is held; an answer still on its way is discarded. */
    clear(): void {
      generation += 1;
      held = null;
      inflight = null;
    },
  };
}

export type ChallengeCache<T> = ReturnType<typeof createChallengeCache<T>>;

const CHECK_EVERY_MS = 10_000;

/**
 * A challenge cache for one Passkey button: primed while `enabled` and the page is visible,
 * refreshed before it goes stale, and cleared when disabled or unmounted.
 */
export function useChallengeCache<T>(
  fetchChallenge: () => Promise<T>,
  enabled: boolean,
): ChallengeCache<T> {
  // The first fetcher is kept: callers pass a module-level API function.
  const [current] = useState(() => createChallengeCache(fetchChallenge));

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void current.prime();
    };
    refresh();
    // Timers in background tabs are throttled; coming back refreshes at once.
    const timer = window.setInterval(refresh, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      current.clear();
    };
  }, [enabled, current]);

  return current;
}
