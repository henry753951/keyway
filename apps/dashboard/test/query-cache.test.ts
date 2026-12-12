import { afterEach, expect, test } from "bun:test";
import { QueryObserver } from "@tanstack/react-query";
import { queryClient, SESSION_EXPIRED } from "../src/lib/query-client";

afterEach(() => queryClient.clear());

test("revisiting a fresh list reuses data; refreshing keeps it visible", async () => {
  let calls = 0;
  let complete: (value: string[]) => void = () => {};
  const options = {
    queryKey: ["cache-test", "list"],
    queryFn: () => {
      calls++;
      return new Promise<string[]>((resolve) => {
        complete = resolve;
      });
    },
  };
  const first = new QueryObserver(queryClient, options);
  const leave = first.subscribe(() => {});
  const initial = queryClient.fetchQuery(options);
  complete(["saved"]);
  await initial;
  leave();
  const returning = new QueryObserver(queryClient, options);
  const stop = returning.subscribe(() => {});
  try {
    expect(calls).toBe(1);
    expect(returning.getCurrentResult().data).toEqual(["saved"]);
    const refresh = queryClient.invalidateQueries({ queryKey: options.queryKey });
    expect(returning.getCurrentResult().data).toEqual(["saved"]);
    expect(returning.getCurrentResult().isFetching).toBe(true);
    complete(["updated"]);
    await refresh;
    expect(returning.getCurrentResult().data).toEqual(["updated"]);
  } finally {
    stop();
  }
});

test("a transient refresh failure retains data; an expired session clears private data", async () => {
  const key = ["cache-test", "private"];
  queryClient.setQueryData(key, ["saved"]);
  await expect(
    queryClient.fetchQuery({
      queryKey: key,
      staleTime: 0,
      retry: false,
      queryFn: async () => {
        throw Object.assign(new Error("offline"), { status: 503 });
      },
    }),
  ).rejects.toThrow("offline");
  expect(queryClient.getQueryData(key)).toEqual(["saved"]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const window = new EventTarget();
  let expired = false;
  window.addEventListener(SESSION_EXPIRED, () => {
    expired = true;
  });
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  try {
    await expect(
      queryClient.fetchQuery({
        queryKey: key,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
          throw Object.assign(new Error("expired"), { status: 401 });
        },
      }),
    ).rejects.toThrow("expired");
    expect(expired).toBe(true);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
