import { expect, test } from "bun:test";
import { schemas } from "../src/api/contract";
import {
  pathTemplate,
  resetSlowRequests,
  sendReport,
  trackRequest,
  type SlowRequest,
} from "../src/lib/slow-requests";

test("only generated route templates survive, even with all-letter account names", () => {
  for (const id of [
    "alice",
    "somebody@example.org",
    "abc%20def",
    "0b6f8c1e-1111-4111-8111-111111111111",
  ]) {
    expect(pathTemplate("/api/v1/admin/users/" + id + "/email?code=private#secret")).toBe(
      "/api/v1/admin/users/:id/email",
    );
  }
  expect(pathTemplate("/api/v1/me/passkeys?x=1#y")).toBe("/api/v1/me/passkeys");
  expect(pathTemplate("/api/v1/other/unknown")).toBeNull();
  expect(pathTemplate("https://external.example/api/v1/me")).toBeNull();
});

const report = (path: SlowRequest["path"]): SlowRequest => ({
  kind: "api",
  method: "GET",
  path,
  status: 200,
  pending: false,
  durationMs: 5_200,
  timing: {
    queued: 4_900,
    dns: 0,
    connect: 0,
    tls: 0,
    ttfb: 250,
    download: 10,
    protocol: "h3",
    transferSize: 812,
  },
  serviceWorker: true,
  visibility: "visible",
  online: true,
  inflight: 3,
  page: "/security/passkeys",
});

test("a report fits the API's schema, and each tab sends few and one per path", () => {
  resetSlowRequests();
  expect(schemas.ClientSlowRequest.safeParse(report("/api/v1/me/passkeys")).success).toBe(true);
  expect(
    schemas.ClientSlowRequest.safeParse({ ...report("/api/v1/me/passkeys"), path: "/x?y=1" })
      .success,
  ).toBe(false);
  const posted: string[] = [];
  const post = (body: string) => posted.push(body);
  const now = 1_000_000;
  expect(sendReport(report("/api/v1/apps"), now, post)).toBe(true);
  expect(sendReport(report("/api/v1/apps"), now + 1, post)).toBe(false);
  for (const path of [
    "/asset/script",
    "/asset/style",
    "/asset/font",
    "/chunk/apps-page",
    "/chunk/account-section",
    "/chunk/users-page",
    "/chunk/catalog-page",
    "/chunk/console-overview",
  ] as const) {
    sendReport(report(path), now, post);
  }
  expect(posted).toHaveLength(8);
  // After the window, the same path may report again.
  expect(sendReport(report("/api/v1/apps"), now + 11 * 60_000, post)).toBe(true);
});

test("a pending request reports once without a query, identity or referrer", () => {
  resetSlowRequests();
  const previous = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  let now = 0;
  const timers = new Map<number, () => void>();
  const posts: RequestInit[] = [];
  try {
    install("window", {
      location: { origin: "https://example.org", pathname: "/admin/users" },
      setTimeout: (run: () => void, ms: number) => {
        timers.set(ms, run);
        return ms;
      },
      clearTimeout: (ms: number) => timers.delete(ms),
    });
    install("performance", { now: () => now });
    install("document", { visibilityState: "visible" });
    install("navigator", { onLine: true });
    install("fetch", async (path: string, options: RequestInit) => {
      if (path === "/api/v1/me/client-diagnostics") posts.push(options);
      return new Response();
    });
    const finish = trackRequest("api", "/api/v1/admin/users/alice/email?code=private");
    now = 10000;
    timers.get(10000)!();
    finish(200);
    expect(timers.size).toBe(0);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.referrerPolicy).toBe("no-referrer");
    const raw = String(posts[0]?.body);
    expect(raw).not.toContain("alice");
    expect(raw).not.toContain("private");
    expect(schemas.ClientSlowRequest.parse(JSON.parse(raw))).toMatchObject({
      path: "/api/v1/admin/users/:id/email",
      pending: true,
      status: null,
      durationMs: 10000,
    });
    const fast = trackRequest("api", "/api/v1/me/passkeys");
    now += 3999;
    fast(200);
    expect(timers.size).toBe(0);
    const slow = trackRequest("api", "/api/v1/me/passkeys");
    now += 4000;
    slow(200);
    timers.get(0)!();
    expect(posts).toHaveLength(2);
    expect(schemas.ClientSlowRequest.parse(JSON.parse(String(posts[1]?.body)))).toMatchObject({
      path: "/api/v1/me/passkeys",
      pending: false,
      status: 200,
      durationMs: 4000,
    });
  } finally {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    resetSlowRequests();
  }
});
