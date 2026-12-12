/**
 * Rows grouped by their local calendar day, for 稽核紀錄 and 活動. The rows keep the order they
 * came in (newest first), so one day is a run of neighbours and a day that spans two pages gets
 * one group per run of rows that share it.
 */
export type DayGroup<T> = { key: string; label: string; items: T[] };

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

/** 今天, 昨天, then the date ("12/6 週日"). */
export function dayLabel(date: Date, now: Date): string {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(date) === dayKey(now)) return "今天";
  if (dayKey(date) === dayKey(yesterday)) return "昨天";
  return new Intl.DateTimeFormat("zh-TW", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).format(date);
}

export function groupByDay<T extends { createdAt: string }>(
  items: readonly T[],
  now: Date,
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  let last: { key: string; items: T[] } | undefined;
  for (const item of items) {
    const date = new Date(item.createdAt);
    const valid = !Number.isNaN(date.getTime());
    const key = valid ? dayKey(date) : "unknown";
    if (last && last.key === key) {
      last.items.push(item);
      continue;
    }
    const group: DayGroup<T> = {
      key,
      label: valid ? dayLabel(date, now) : "時間不明",
      items: [item],
    };
    groups.push(group);
    last = group;
  }
  return groups;
}
