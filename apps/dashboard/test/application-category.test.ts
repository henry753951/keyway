import { expect, test } from "bun:test";
import { DEFAULT_CATEGORY, sortCategories } from "../src/lib/application-category";

test("categories sort by name with 未分類 last; legacy names stay as stored", () => {
  expect(DEFAULT_CATEGORY).toBe("未分類");
  expect(sortCategories(["未分類", "服務", "基礎建設", "服務"])).toEqual([
    "服務",
    "基礎建設",
    "未分類",
  ]);
  expect(sortCategories(["Lab services", "未分類", "研究工具"])).toEqual([
    "研究工具",
    "Lab services",
    "未分類",
  ]);
  expect(sortCategories(["研究工具"])).toEqual(["研究工具"]);
});
