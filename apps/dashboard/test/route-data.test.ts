import { afterEach, expect, test } from "bun:test";
import { QueryObserver } from "@tanstack/react-query";
import { prepareRouteData } from "../src/app/route-data";
import { getApps } from "../src/api/client";
import { queryClient } from "../src/lib/query-client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  queryClient.clear();
});

test("pointer intent, navigation and the mounted page share one read", async () => {
  let calls = 0;
  let complete: (response: Response) => void = () => {};
  globalThis.fetch = async () => {
    calls++;
    return new Promise<Response>((resolve) => {
      complete = resolve;
    });
  };
  const intent = prepareRouteData("/", false);
  const navigation = prepareRouteData("/", false);
  const page = new QueryObserver(queryClient, {
    queryKey: ["apps"],
    queryFn: ({ signal }) => getApps(signal),
  });
  const leave = page.subscribe(() => {});
  try {
    expect(calls).toBe(1);
    complete(Response.json([]));
    await Promise.all([intent, navigation]);
    expect(page.getCurrentResult().data).toEqual([]);
    await prepareRouteData("/", false);
    expect(calls).toBe(1);
  } finally {
    leave();
  }
});

test("failed preparation exposes the API error without a second mount request", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: "forbidden" }, { status: 403 });
  };
  await prepareRouteData("/", false);
  await prepareRouteData("/", false);
  const page = new QueryObserver(queryClient, {
    queryKey: ["apps"],
    queryFn: ({ signal }) => getApps(signal),
    retryOnMount: false,
  });
  const leave = page.subscribe(() => {});
  try {
    expect(page.getCurrentResult().isError).toBe(true);
    expect(page.getCurrentResult().data).toBeUndefined();
    expect(page.getCurrentResult().error).toMatchObject({ status: 403 });
    expect(calls).toBe(1);
    await page.refetch();
    expect(calls).toBe(2, "explicit retry still starts a new read");
  } finally {
    leave();
  }
});
