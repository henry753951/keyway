import assert from "node:assert/strict";
import test from "node:test";
import {
  excerpt,
  plainText,
  safeHref,
  unsafeLink,
} from "../src/features/announcements/markdown.ts";
import { announcementPosted, catalog } from "../src/features/notifications/catalog.ts";
import { topicChannelEnabled } from "../src/features/notifications/topics.ts";

test("announcement links may only point to the web, mail or a Keyway page", () => {
  for (const href of ["https://example.test", "http://example.test/a", "mailto:a@b.test", "/apps"])
    assert.equal(safeHref(href), true, href);
  for (const href of [
    "javascript:alert(1)",
    "data:text/html,x",
    "//evil.test",
    "/\\evil.test",
    "x",
  ])
    assert.equal(safeHref(href), false, href);
  assert.equal(unsafeLink("看 [這裡](https://example.test) 與 [那裡](/apps)"), null);
  assert.equal(unsafeLink("[x](javascript:alert(1))"), "javascript:alert(1");
});

test("the inbox and push get plain text, never markup", () => {
  assert.equal(
    plainText("# 標題\n\n- **粗體** 與 *斜體*\n- `代碼` [連結](https://example.test)"),
    "標題\n\n・粗體 與 斜體\n・代碼 連結",
  );
  assert.equal(excerpt("一".repeat(200), 10), `${"一".repeat(9)}…`);
});

test("announcement.posted renders its category and maintenance window, and can skip push", () => {
  assert.equal(catalog.get("announcement.posted"), announcementPosted);
  const data = {
    title: "NAS 維護",
    excerpt: "週六晚上停機。",
    category: "MAINTENANCE" as const,
    maintenance: { start: "2026-12-12T14:00:00.000Z", end: "2026-12-12T18:00:00.000Z" },
    push: false,
  };
  const rendered = announcementPosted.render(data, {
    actorName: "王小明",
    timeZone: "Asia/Taipei",
  });
  assert.equal(rendered.title, "維護：NAS 維護");
  assert.match(rendered.body, /^維護時間：12\/12.*22:00 – 12\/13.*02:00。王小明：週六晚上停機。$/);
  assert.equal(
    announcementPosted.render(
      { ...data, category: null, maintenance: null },
      {
        actorName: null,
        timeZone: "UTC",
      },
    ).title,
    "公告：NAS 維護",
  );
  const override = announcementPosted.channels?.(data);
  assert.equal(topicChannelEnabled(announcementPosted, "push", { push: true }, override), false);
  assert.equal(topicChannelEnabled(announcementPosted, "inbox", { inbox: false }, override), true);
  const withPush = announcementPosted.channels?.({ ...data, push: true });
  assert.equal(topicChannelEnabled(announcementPosted, "push", undefined, withPush), true);
  assert.equal(topicChannelEnabled(announcementPosted, "push", { push: false }, withPush), false);
});
