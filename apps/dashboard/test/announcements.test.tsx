import { defaultTabs } from "../src/app/tab-bar";
import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/api/client";
import { MobileTabBar } from "../src/app/components/mobile-nav";
import { NavBadge, SidebarNav } from "../src/app/components/sidebar-nav";
import { navTree } from "../src/app/navigation";
import { canOpenRoute, routeOf } from "../src/app/routes";
import { matchPeople } from "../src/features/announcements/audience-picker";
import {
  getAnnouncements,
  getUnreadAnnouncements,
  type AnnouncementSummary,
} from "../src/features/announcements/client";
import {
  announcementPatch,
  blankDraft,
  draftProblem,
  newAnnouncement,
  type Draft,
} from "../src/features/announcements/draft";
import { AnnouncementBody, safeHref } from "../src/features/announcements/markdown";
import {
  announcementError,
  badgeText,
  filterAnnouncements,
  groupAnnouncements,
} from "../src/features/announcements/meta";
import { parseView, viewPath } from "../src/features/announcements/announcements-page";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const summary = (over: Partial<AnnouncementSummary> = {}): AnnouncementSummary => ({
  id: "6c1e3c4a-0000-4000-8000-000000000001",
  title: "NAS 維護",
  excerpt: "週六晚上停機",
  category: "MAINTENANCE",
  pinned: false,
  maintenance: null,
  expiresAt: null,
  createdAt: "2026-12-06T10:00:00.000Z",
  editedAt: null,
  author: { id: "6c1e3c4a-0000-4000-8000-0000000000aa", username: "wang", displayName: "王小明" },
  mine: false,
  read: false,
  ...over,
});

describe("list and unread badge", () => {
  test("the list and the unread count are parsed at the trust boundary", async () => {
    const list = { items: [summary()], unread: 1 };
    const asked: string[] = [];
    globalThis.fetch = async (input) => {
      asked.push(String(input));
      return String(input).endsWith("unread-count") ? json({ unread: 3 }) : json(list);
    };
    expect((await getAnnouncements("current")).items[0]?.title).toBe("NAS 維護");
    await getAnnouncements("expired");
    expect(await getUnreadAnnouncements()).toBe(3);
    expect(asked).toEqual([
      "/api/v1/announcements",
      "/api/v1/announcements?status=expired",
      "/api/v1/announcements/unread-count",
    ]);
    globalThis.fetch = async () => json({ items: [{ ...summary(), category: "NOPE" }], unread: 0 });
    await expect(getAnnouncements("current")).rejects.toThrow();
  });

  test("search and category narrow the list; pinned ones come first in their own group", () => {
    const items = [
      summary({ id: "a", pinned: true, title: "置頂的", category: "UPDATE" }),
      summary({ id: "b" }),
      summary({ id: "c", title: "新應用上線", category: "NEW_APP", author: null }),
    ];
    expect(filterAnnouncements(items, { q: "", category: "all" }).map((i) => i.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(
      filterAnnouncements(items, { q: "王小明 停機", category: "all" }).map((i) => i.id),
    ).toEqual(["a", "b"]);
    expect(filterAnnouncements(items, { q: "", category: "NEW_APP" }).map((i) => i.id)).toEqual([
      "c",
    ]);
    const groups = groupAnnouncements(items);
    expect(groups.pinned.map((i) => i.id)).toEqual(["a"]);
    expect(groups.rest.map((i) => i.id)).toEqual(["b", "c"]);
  });

  test("the badge shows the count, nothing at zero, and 99+ past 99", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(undefined)).toBeNull();
    expect(badgeText(7)).toBe("7");
    expect(badgeText(120)).toBe("99+");
    expect(renderToStaticMarkup(<NavBadge count={0} />)).toBe("");
    expect(renderToStaticMarkup(<NavBadge count={3} />)).toContain(
      '3<span class="sr-only"> 則未讀</span>',
    );
  });

  test("公告 is in 我的工作區 for members and admins, with its badge in the sidebar", () => {
    const groups = navTree("workspace", { roles: ["member"] });
    const paths = groups.flatMap((group) => group.items.map((item) => item.path));
    expect(paths).toContain("/announcements");
    expect(canOpenRoute("/announcements", [])).toBe(true);
    expect(routeOf("/announcements/a/6c1e3c4a-0000-4000-8000-000000000001")).toBe("/announcements");
    const sidebar = renderToStaticMarkup(
      <SidebarNav
        groups={groups}
        route="/"
        pathname="/"
        onNavigate={() => undefined}
        badges={{ "/announcements": 4 }}
      />,
    );
    expect(sidebar).toMatch(/公告<\/span><span[^>]*>4<span class="sr-only"> 則未讀/);
    const read = renderToStaticMarkup(
      <SidebarNav
        groups={groups}
        route="/"
        pathname="/"
        onNavigate={() => undefined}
        badges={{}}
      />,
    );
    expect(read).not.toContain("則未讀");
  });

  test("on phones, unread 公告 behind 更多 puts a dot on it", () => {
    const groups = navTree("workspace", { roles: ["member"] });
    const nodes = groups.flatMap((group) => group.items);
    const tabs = defaultTabs("workspace", nodes);
    const bar = (count: number) =>
      renderToStaticMarkup(
        <MobileTabBar
          tabs={tabs}
          others={nodes.filter((node) => !tabs.includes(node))}
          onEdit={() => undefined}
          route="/"
          onNavigate={() => undefined}
          onMore={() => undefined}
          badges={{ "/announcements": count }}
        />,
      );
    expect(bar(2)).toContain("，有未讀");
    expect(bar(0)).not.toContain("，有未讀");
  });

  test("the reader and composer are URLs under /announcements", () => {
    const id = "6c1e3c4a-0000-4000-8000-000000000001";
    for (const path of [
      "/announcements",
      "/announcements/new",
      `/announcements/a/${id}`,
      `/announcements/a/${id}/edit`,
    ])
      expect(viewPath(parseView(path))).toBe(path);
    expect(parseView("/announcements/a/not-an-id")).toEqual({ name: "list" });
  });
});

describe("compose", () => {
  const ready: Draft = { ...blankDraft, title: " 標題 ", body: " 內容 " };
  const now = Date.parse("2026-12-06T10:00:00.000Z");

  test("says what is missing, one line at a time", () => {
    expect(draftProblem(blankDraft, false, now)).toBe("請輸入標題。");
    expect(draftProblem({ ...blankDraft, title: "x" }, false, now)).toBe("請輸入內容。");
    expect(draftProblem({ ...ready, title: "長".repeat(121) }, false, now)).toBe(
      "標題最多 120 字。",
    );
    expect(draftProblem({ ...ready, body: "長".repeat(20_001) }, false, now)).toBe(
      "內容太長，請縮短後再發佈。",
    );
    expect(draftProblem({ ...ready, maintenanceOn: true }, false, now)).toBe(
      "請選擇維護的開始與結束時間。",
    );
    expect(
      draftProblem(
        { ...ready, maintenanceOn: true, start: "2026-12-08T22:00", end: "2026-12-08T21:00" },
        false,
        now,
      ),
    ).toBe("維護結束要晚於開始。");
    expect(
      draftProblem({ ...ready, expiryOn: true, expiresAt: "2026-12-01T00:00" }, false, now),
    ).toBe("下架時間要在現在之後。");
    const nobody = { ...ready, audience: { all: false, roleIds: [], userIds: [] } };
    expect(draftProblem(nobody, false, now)).toBe("請選擇要給誰看。");
    expect(draftProblem(nobody, true, now)).toBeNull();
    expect(draftProblem(ready, false, now)).toBeNull();
  });

  test("posts to everyone, roles or people, with independent push and opt-in email delivery", () => {
    const toEveryone = newAnnouncement(
      { ...ready, audience: { all: true, roleIds: ["r"], userIds: ["u"] }, pinned: true },
      false,
    );
    expect(toEveryone).toEqual({
      title: "標題",
      body: "內容",
      category: null,
      maintenance: null,
      expiresAt: null,
      pinned: false,
      audience: { all: true, roleIds: [], userIds: [] },
      push: true,
      forceEmail: false,
    });
    expect(newAnnouncement({ ...ready, push: false, forceEmail: true }, false)).toMatchObject({
      push: false,
      forceEmail: true,
    });
    expect(announcementPatch({ ...ready, forceEmail: true }, true)).not.toHaveProperty(
      "forceEmail",
    );
    expect(
      announcementError(new ApiError(400, "x", "email_not_configured", {}), "fallback"),
    ).toContain("寄信服務");
    const toSome = newAnnouncement(
      { ...ready, audience: { all: false, roleIds: ["r"], userIds: ["u"] }, push: false },
      true,
    );
    expect(toSome.audience).toEqual({ all: false, roleIds: ["r"], userIds: ["u"] });
    expect(toSome.push).toBe(false);
    expect("pinned" in announcementPatch(ready, false)).toBe(false);
    expect(announcementPatch({ ...ready, pinned: true }, true).pinned).toBe(true);
  });

  test("people search skips the chosen and shows a few", () => {
    const people = Array.from({ length: 10 }, (_, index) => ({
      id: `p${index}`,
      username: `user${index}`,
      displayName: `成員 ${index}`,
    }));
    expect(matchPeople(people, [], "")).toEqual([]);
    expect(matchPeople(people, ["p1"], "成員").map((p) => p.id)).toEqual([
      "p0",
      "p2",
      "p3",
      "p4",
      "p5",
      "p6",
    ]);
    expect(matchPeople(people, [], "USER9").map((p) => p.id)).toEqual(["p9"]);
  });

  test("a rate limit says which one and when", () => {
    const limited = (scope: string) =>
      announcementError(
        new ApiError(429, "x", "rate_limited", {
          error: "rate_limited",
          scope,
          limit: scope === "hour" ? 10 : 30,
          retryAt: "2026-12-06T12:00:00.000Z",
        }),
        "fallback",
      );
    expect(limited("hour")).toMatch(/^一小時最多發佈 10 則，.+ 後可以再發佈。$/);
    expect(limited("day")).toMatch(/^一天最多發佈 30 則，/);
    expect(limited("site")).toMatch(/^今天全站的公告已達上限，/);
    expect(announcementError(new ApiError(429, "x", "rate_limited", {}), "f")).toBe(
      "發佈太多次了，請稍後再試。",
    );
  });
});

describe("body", () => {
  test("renders a Markdown subset as elements, never HTML, and drops unsafe links", () => {
    const html = renderToStaticMarkup(
      <AnnouncementBody
        body={
          "## 注意\n\n<script>alert(1)</script> **粗體**\n- [文件](https://example.test)\n- [壞](javascript:alert(1))\n- [頁面](/account)"
        }
      />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<strong");
    expect(html).toContain('href="https://example.test"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="/account"');
    expect(html).not.toContain("javascript:");
    expect(safeHref("//evil.test")).toBe(false);
  });
});
