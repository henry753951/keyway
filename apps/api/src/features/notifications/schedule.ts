/**
 * Delivery timing: retry backoff, giving up, and the end of quiet hours. Pure, so the job's
 * timing rules are tested without a database or a clock.
 */

/** Minutes to wait after the 1st, 2nd, 3rd and later failed attempts. */
export const backoffMinutes = [1, 5, 30, 120] as const;
/** A notification older than this is not delivered any more: late news is worse than none. */
export const giveUpAfterMs = 24 * 60 * 60_000;

export const isStale = (createdAt: Date, now: Date) =>
  now.getTime() - createdAt.getTime() > giveUpAfterMs;

/**
 * The next attempt after `failures` failed attempts (at least `notBefore`, e.g. a provider's
 * Retry-After), or null when it would fall more than a day after the notification was created.
 */
export function nextAttempt(
  failures: number,
  createdAt: Date,
  now: Date,
  notBefore?: Date,
): Date | null {
  const step = backoffMinutes[Math.min(Math.max(failures, 1), backoffMinutes.length) - 1]!;
  const at = Math.max(now.getTime() + step * 60_000, notBefore?.getTime() ?? 0);
  return at - createdAt.getTime() > giveUpAfterMs ? null : new Date(at);
}

/** Minutes after local midnight; start after end spans midnight (22:00–07:00). */
export type QuietHours = { start: number; end: number; timeZone: string };

/** The local wall-clock minute and second of `at` in `timeZone`. */
function localClock(at: Date, timeZone: string): { minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((item) => item.type === type)?.value ?? 0);
  return { minute: (part("hour") % 24) * 60 + part("minute"), second: part("second") };
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value.length <= 100;
  } catch {
    return false;
  }
}

/**
 * While `at` falls inside quiet hours, the moment they end (push waits until then; nothing
 * is dropped); otherwise null.
 */
export function quietUntil(at: Date, quiet: QuietHours | null): Date | null {
  if (!quiet || quiet.start === quiet.end || !isTimeZone(quiet.timeZone)) return null;
  const { minute, second } = localClock(at, quiet.timeZone);
  const { start, end } = quiet;
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!inside) return null;
  const wait = (end - minute + 1440) % 1440;
  // Whole minutes from the current local minute; a DST change moves it by at most an hour.
  return new Date(at.getTime() + wait * 60_000 - second * 1000 - at.getMilliseconds());
}
