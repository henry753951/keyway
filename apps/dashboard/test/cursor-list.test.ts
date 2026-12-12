import { afterEach, expect, test } from "bun:test";
import { InfiniteQueryObserver } from "@tanstack/react-query";
import type { AuditEvent } from "../src/api/contract";
import { prepareRouteData } from "../src/app/route-data";
import { auditList } from "../src/features/operations/audit-list";
import { userList } from "../src/features/users/lib/user-list";
import {
  cursorListOptions,
  shouldLoadNextPage,
  type CursorList,
  type NextPageState,
} from "../src/hooks/use-cursor-list";
import { queryClient } from "../src/lib/query-client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  queryClient.clear();
});

const idle: NextPageState = {
  hasNextPage: true,
  isFetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
};

test("the next page loads once, only while more exist, and after a failure only on retry", () => {
  expect(shouldLoadNextPage(idle)).toBe(true);
  expect(shouldLoadNextPage({ ...idle, hasNextPage: false })).toBe(false);
  expect(shouldLoadNextPage({ ...idle, isFetching: true, isFetchingNextPage: true })).toBe(false);
  expect(shouldLoadNextPage({ ...idle, isFetching: true }), "a refresh is in flight").toBe(false);
  expect(shouldLoadNextPage({ ...idle, isFetchNextPageError: true })).toBe(false);
  expect(shouldLoadNextPage({ ...idle, isFetchNextPageError: true }, true)).toBe(true);
  expect(shouldLoadNextPage({ ...idle, hasNextPage: false }, true)).toBe(false);
});

function auditEvent(index: number): AuditEvent {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    actorId: null,
    actorName: null,
    action: "test",
    targetType: "user",
    targetId: null,
    outcome: "success",
    createdAt: "2026-11-27T00:00:00.000Z",
  } as AuditEvent;
}

test("audit pages end when the API returns no row beyond the page", () => {
  const full = Array.from({ length: 51 }, (_, index) => auditEvent(index));
  expect(auditList.nextCursor(full)).toBe(full[49]!.id);
  expect(auditList.items(full)).toHaveLength(50);
  expect(auditList.nextCursor(full.slice(0, 50))).toBeNull();
  expect(auditList.nextCursor([])).toBeNull();
});

/** Pages of two items from a list of `total`, cursor = last id; answers wait for `release`. */
function pagedList(name: string, total: number) {
  const calls: (string | undefined)[] = [];
  const waiting: (() => void)[] = [];
  const list: CursorList<{ items: number[]; next: string | null }, number> = {
    queryKey: ["test", name],
    fetchPage: async (cursor) => {
      calls.push(cursor);
      await new Promise<void>((resolve) => waiting.push(resolve));
      const start = cursor ? Number(cursor) : 0;
      const items = Array.from({ length: Math.min(2, total - start) }, (_, i) => start + i);
      return { items, next: start + 2 < total ? String(start + 2) : null };
    },
    nextCursor: (page) => page.next,
    items: (page) => page.items,
  };
  const release = async () => {
    while (waiting.length) waiting.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { list, calls, release };
}

test("asking for the next page twice while it loads starts one request", async () => {
  const { list, calls, release } = pagedList("dedupe", 5);
  const observer = new InfiniteQueryObserver(queryClient, cursorListOptions(list));
  const leave = observer.subscribe(() => {});
  try {
    await release();
    expect(observer.getCurrentResult().data?.pages).toHaveLength(1);
    const first = observer.fetchNextPage({ cancelRefetch: false });
    const second = observer.fetchNextPage({ cancelRefetch: false });
    expect(calls).toEqual([undefined, "2"]);
    await release();
    await Promise.all([first, second]);
    expect(observer.getCurrentResult().data?.pages.flatMap(list.items)).toEqual([0, 1, 2, 3]);
    const last = observer.fetchNextPage({ cancelRefetch: false });
    await release();
    await last;
    const result = observer.getCurrentResult();
    expect(result.data?.pages.flatMap(list.items)).toEqual([0, 1, 2, 3, 4]);
    expect(result.hasNextPage, "the last page ends the list").toBe(false);
  } finally {
    leave();
  }
});

test("a new filter starts from its first page; the old list's late answer stays with it", async () => {
  const before = pagedList("filter-a", 6);
  const after = pagedList("filter-b", 6);
  const observer = new InfiniteQueryObserver(queryClient, cursorListOptions(before.list));
  const leave = observer.subscribe(() => {});
  try {
    await before.release();
    void observer.fetchNextPage({ cancelRefetch: false });
    observer.setOptions(cursorListOptions(after.list));
    await after.release();
    await before.release();
    const result = observer.getCurrentResult();
    expect(after.calls).toEqual([undefined]);
    expect(result.data?.pages.flatMap(after.list.items)).toEqual([0, 1]);
  } finally {
    leave();
  }
});

test("the route prefetch fills the same cached first page the users list grows", async () => {
  let calls = 0;
  const other: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    // The NAS step and row read whether NAS is set up from the same prefetch.
    if (url.includes("/me/nas")) {
      other.push("/me/nas");
      return Response.json({ configured: false, account: null });
    }
    calls++;
    return Response.json({ items: [], nextCursor: null, total: 0 });
  };
  await prepareRouteData("/admin/users", true);
  expect(other).toEqual(["/me/nas"]);
  const observer = new InfiniteQueryObserver(queryClient, cursorListOptions(userList("")));
  const leave = observer.subscribe(() => {});
  try {
    expect(observer.getCurrentResult().data?.pages).toHaveLength(1);
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    expect(calls).toBe(1);
  } finally {
    leave();
  }
});
