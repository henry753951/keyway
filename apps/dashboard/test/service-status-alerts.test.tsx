import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ActiveAlerts } from "../src/features/service-status/active-alerts";
import { loadActiveAlerts, type ActiveAlert } from "../src/features/service-status/client";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const item: ActiveAlert = {
  id: "demo",
  title: "範例服務異常",
  count: 3,
  severity: "critical",
  summary: "<b>測試</b>",
  since: "2026-10-01T06:00:00Z",
};

test("active alerts are read from the admin contract with cancellation", async () => {
  const { signal } = new AbortController();
  globalThis.fetch = async (path, options) => {
    expect(String(path)).toBe("/api/v1/admin/alerts/active");
    expect(options?.signal).toBe(signal);
    expect(options?.credentials).toBe("same-origin");
    return Response.json({ items: [item] });
  };
  expect(await loadActiveAlerts(signal)).toEqual([item]);
  globalThis.fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });
  await expect(loadActiveAlerts(signal)).rejects.toMatchObject({ status: 403 });
});
const rows = (items?: ActiveAlert[], failed = false) =>
  renderToStaticMarkup(<ActiveAlerts items={items} failed={failed} retry={() => {}} />);
test("active alerts retain server order, group size, severity and escaped summary", () => {
  const html = rows([
    item,
    { ...item, id: "other", count: 1, severity: "warning", title: "延遲過高", summary: "" },
  ]);
  expect(html).toContain("需要處理");
  expect(html).toContain("共 3 項");
  expect(html).not.toContain("共 1 項");
  expect(html).toContain("嚴重");
  expect(html).toContain("警告");
  expect(html.indexOf("範例服務異常")).toBeLessThan(html.indexOf("延遲過高"));
  expect(html).toContain("&lt;b&gt;測試&lt;/b&gt;");
});
test("only a successful empty response means no active alerts, and a failed refresh hides stale details", () => {
  expect(rows()).toBe("");
  expect(rows([])).toContain("目前沒有待處理的告警");
  const error = rows([item], true);
  expect(error).toContain("重試");
  expect(error).not.toContain(item.title);
  expect(error).not.toContain("目前沒有待處理的告警");
});
