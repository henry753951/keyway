/**
 * Dates and times, one way everywhere (DESIGN.md §5). Times are 24-hour, dates M/D (the year only
 * when it is not this year). A range leaves out what repeats: `12/7 21:00–23:00`,
 * `12/7 21:00–01:00` (a night: the end is the next morning, within `NIGHT_HOURS`),
 * `12/7 21:00–12/8 09:00`, `12/7–12/9` (whole days).
 */

/** A range that ends on the next day within this many hours reads as one night. */
export const NIGHT_HOURS = 6;
const DASH = "–";

type DateInput = Date | string | number;
const toDate = (value: DateInput) => (value instanceof Date ? value : new Date(value));
const valid = (date: Date) => !Number.isNaN(date.getTime());
const pad = (value: number) => String(value).padStart(2, "0");

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** `12/7`, or `2027/1/3` outside the current year (of `now`). */
export function formatDay(value: DateInput, now: Date = new Date()): string {
  const date = toDate(value);
  if (!valid(date)) return "—";
  const day = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()}/${day}`;
}

/** `21:05`. */
export function formatTime(value: DateInput): string {
  const date = toDate(value);
  return valid(date) ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : "—";
}

/** `12/7 21:05` (the year only outside the current one). */
export function formatDateTime(value: DateInput, now: Date = new Date()): string {
  const date = toDate(value);
  return valid(date) ? `${formatDay(date, now)} ${formatTime(date)}` : "—";
}

const midnight = (date: Date) =>
  date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0;

/**
 * A range on one short line, leaving out what repeats. An open end (`end` null) reads
 * `12/7 21:00 起`. With `allDay`, or when both ends fall on midnight, only the days show; the
 * end is then exclusive (a stay to 12/9 00:00 is `12/7–12/8`).
 */
export function formatRange(
  startValue: DateInput,
  endValue: DateInput | null | undefined,
  options: { now?: Date; allDay?: boolean } = {},
): string {
  const now = options.now ?? new Date();
  const start = toDate(startValue);
  if (!valid(start)) return "—";
  if (endValue === null || endValue === undefined) return `${formatDateTime(start, now)} 起`;
  const end = toDate(endValue);
  if (!valid(end) || end.getTime() <= start.getTime()) return formatDateTime(start, now);
  // Both ends in the year of `now` show no year; otherwise both show it.
  const year =
    start.getFullYear() === now.getFullYear() && end.getFullYear() === now.getFullYear()
      ? now
      : new Date(Number.NaN);
  const day = (date: Date) =>
    valid(year)
      ? formatDay(date, year)
      : `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;

  if (options.allDay || (midnight(start) && midnight(end))) {
    const last = new Date(end.getTime() - 1);
    return sameDay(start, last) ? day(start) : `${day(start)}${DASH}${day(last)}`;
  }
  if (sameDay(start, end)) return `${day(start)} ${formatTime(start)}${DASH}${formatTime(end)}`;
  const nextDay = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const night = sameDay(nextDay, end) && end.getTime() - start.getTime() <= NIGHT_HOURS * 3_600_000;
  return night
    ? `${day(start)} ${formatTime(start)}${DASH}${formatTime(end)}`
    : `${day(start)} ${formatTime(start)}${DASH}${day(end)} ${formatTime(end)}`;
}

/** Month, day and time without the year, for lists where the year is obvious. */
export function formatShortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "時間格式不符"
    : new Intl.DateTimeFormat("zh-TW", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(date);
}

/** A full date and time (`2026年12月7日 下午9:00`). */
export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "時間格式不符"
    : new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
