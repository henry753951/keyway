import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { ChooseStep, DeviceStep } from "../src/features/auth/components/email-steps";
import { subscribe, type LiveEvent } from "../src/features/auth/device-approval/live";

const id = "6c1e3c4a-0000-4000-8000-000000000001";

test("a site without mail can still ask a device and never offers a code", () => {
  const choose = renderToStaticMarkup(
    <ChooseStep identity="member" busy={null} onDevices={() => {}} />,
  );
  expect(choose).toContain("用其他裝置核准");
  expect(choose).not.toContain("寄送驗證碼");
  for (const state of ["pending", "expired", "denied"] as const) {
    const screen = renderToStaticMarkup(<DeviceStep number={42} state={state} busy={false} />);
    expect(screen).not.toContain("驗證碼");
  }
  expect(
    renderToStaticMarkup(<DeviceStep number={42} state="pending" busy={false} onMail={() => {}} />),
  ).toContain("改用驗證碼");
});

test("foreground reads do not overlap, and hiding or unsubscribing aborts a pending read", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const worker = new EventTarget();
  const events: LiveEvent[] = [];
  const requests: { signal: AbortSignal; resolve: (response: Response) => void }[] = [];
  const timers = new Map<number, () => void>();
  let next = 0;
  const window = {
    setTimeout(callback: () => void, ms: number) {
      timers.set(++next, callback);
      delays.push(ms);
      return next;
    },
    clearTimeout(handle: number) {
      timers.delete(handle);
    },
  };
  const delays: number[] = [];
  const overrides = {
    window,
    document: page,
    navigator: { serviceWorker: worker },
    fetch: (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve) => {
        requests.push({ resolve, signal: init.signal! });
      }),
  };
  const old = Object.getOwnPropertyDescriptors(globalThis);
  const visibility = (state: string) => {
    page.visibilityState = state;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const wake = () =>
    worker.dispatchEvent(
      new MessageEvent("message", { data: { type: "keyway:sign-in-request", id } }),
    );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const open = {
    id,
    device: "Firefox",
    ipAddress: null,
    createdAt: "2026-01-01T00:00:00Z",
    expiresAt: "2026-01-01T00:02:00Z",
    choices: [18, 42, 63],
    state: "pending",
    hasPasskey: true,
  };
  let stop: (() => void) | undefined;
  try {
    for (const [key, value] of Object.entries(overrides))
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    stop = subscribe((event) => events.push(event));
    wake();
    expect(requests).toHaveLength(0);
    visibility("visible");
    wake();
    wake();
    expect(requests).toHaveLength(1);
    requests[0]!.resolve(Response.json({ requests: [open] }));
    await settle();
    expect(events).toEqual([{ type: "request", id }]);
    expect(delays).toEqual([0]);
    timers.get(next)!();
    requests[1]!.resolve(Response.json({ requests: [open] }));
    await settle();
    expect(delays).toEqual([0, 15000]);
    expect(events).toHaveLength(1);
    wake();
    visibility("hidden");
    expect(requests[2]!.signal.aborted).toBe(true);
    requests[2]!.resolve(Response.json({ requests: [] }));
    await settle();
    expect(events).toHaveLength(1);
    expect(timers.size).toBe(0);
    visibility("visible");
    requests[3]!.resolve(Response.json({ requests: [] }));
    await settle();
    expect(events.at(-1)).toEqual({ type: "closed", id });
    wake();
    stop();
    expect(requests[4]!.signal.aborted).toBe(true);
    wake();
    expect(requests).toHaveLength(5);
  } finally {
    stop?.();
    for (const key of Object.keys(overrides)) {
      if (old[key]) Object.defineProperty(globalThis, key, old[key]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("push opens the matching request only, and a closing push removes the tagged notification", async () => {
  const messages: unknown[] = [];
  const shown: NotificationOptions[] = [];
  const closed: string[] = [];
  let onPush: (event: unknown) => void;
  const self = {
    location: { origin: "https://example.test" },
    addEventListener(type: string, handler: (event: unknown) => void) {
      if (type === "push") onPush = handler;
    },
    clients: { matchAll: async () => [{ postMessage: (event: unknown) => messages.push(event) }] },
    registration: {
      showNotification: async (_title: string, options: NotificationOptions) => {
        shown.push(options);
      },
      getNotifications: async ({ tag }: { tag: string }) => [{ close: () => closed.push(tag) }],
    },
  };
  runInNewContext(readFileSync(new URL("../public/notifications-sw.js", import.meta.url), "utf8"), {
    self,
    URL,
  });
  async function send(kind: string) {
    const calls: Promise<void>[] = [];
    onPush({
      data: { json: () => ({ kind, requestId: id, url: "https://example.invalid/" }) },
      waitUntil: (work: Promise<void>) => calls.push(work),
    });
    await Promise.all(calls);
  }
  await send("sign_in_request");
  expect(shown[0]?.data.url).toBe("/?sign-in-request=" + id);
  expect(shown[0]?.tag).toBe("sign-in:" + id);
  expect(messages).toContainEqual({ type: "keyway:sign-in-request", id });
  await send("sign_in_closed");
  expect(messages).toContainEqual({ type: "keyway:sign-in-closed", id });
  expect(closed).toEqual(["sign-in:" + id]);
});
