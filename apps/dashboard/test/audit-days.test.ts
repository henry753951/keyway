import { expect, test } from "bun:test";
import { dayLabel, groupByDay } from "../src/features/operations/audit/days";

// Local-time dates, so the assertions hold in any time zone.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();
const now = new Date(2026, 11, 8, 15, 0);

test("稽核紀錄: consecutive rows share one day group, labelled 今天 and 昨天", () => {
  const groups = groupByDay(
    [
      { id: "1", createdAt: at(8, 9) },
      { id: "2", createdAt: at(8, 8) },
      { id: "3", createdAt: at(7, 23) },
      { id: "4", createdAt: at(7, 1) },
      { id: "5", createdAt: at(5, 12) },
    ],
    now,
  );
  expect(groups.map((group) => group.label)).toEqual(["今天", "昨天", groups[2]!.label]);
  expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([
    ["1", "2"],
    ["3", "4"],
    ["5"],
  ]);
});

test("稽核紀錄: a day split by a page boundary keeps one group per run of rows", () => {
  const groups = groupByDay(
    [
      { id: "1", createdAt: at(8, 9) },
      { id: "2", createdAt: at(8, 8) },
    ],
    now,
  );
  expect(groups).toHaveLength(1);
  expect(dayLabel(new Date(2026, 11, 8), now)).toBe("今天");
});

test("稽核紀錄: an unreadable date gets its own group", () => {
  const groups = groupByDay([{ id: "x", createdAt: "not a date" }], now);
  expect(groups[0]!.label).toBe("時間不明");
});
