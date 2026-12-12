import { afterEach, expect, test } from "bun:test";
import { guestApi } from "../src/features/guest-access/client";
import { stepOfNext } from "../src/features/guest-access/guest-sign-in-screen";
import { policyOf } from "../src/features/app-routes/client";
import { policyText } from "../src/features/app-routes/components/shared";
import { parseCatalogView, catalogPath, accessParent } from "../src/features/catalog/views";
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const info = {
  app: { name: "Example", host: "app.example.org", entryId: "a" },
  audiences: { members: true, externals: true },
  optional: false,
  returnUrl: "https://app.example.org",
  memberLoginUrl: "/login?returnTo=%2F",
  welcomeText: null,
  contactEmail: null,
  nameMode: "OFF",
  stay: { choices: [0], default: 0 },
  guest: null,
};
test("guests opt in per route and remain visible when members are off", () => {
  for (const mode of ["PUBLIC", "SSO", "SSO_ROLES"] as const)
    expect(policyOf(mode).externals.enabled).toBe(false);
  expect(
    policyText({
      ...policyOf("SSO"),
      members: { enabled: false, rolesOnly: false },
      externals: { enabled: true },
    }),
  ).toBe("需要登入 · 外部人員");
});
test("guest and approval links keep their owner or admin base and correct parent", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const base of ["/services/routes", "/admin/routes"] as const) {
    const root = base + "/a/" + id + "/access/";
    for (const [path, parent] of [
      ["requests", "externals"],
      ["guest/" + id, "guests"],
      ["patterns", "externals"],
      ["sign-in", "externals"],
    ]) {
      const view = parseCatalogView(base, root + path);
      if (view.name !== "access") throw Error("route not parsed");
      expect(catalogPath(base, view)).toBe(root + path);
      expect(catalogPath(base, accessParent(view))).toBe(root + parent);
    }
    expect(parseCatalogView(base, root + "guest/no-such-id")).toEqual({
      name: "item",
      id,
      tab: "access",
    });
  }
});
test("guest replies reject unsafe links and member sign-in outside this site", async () => {
  for (const patch of [
    { returnUrl: "javascript:alert(1)" },
    { returnUrl: "//other.test" },
    { memberLoginUrl: "https://other.test/login" },
    { memberLoginUrl: "/\\other.test" },
    { memberLoginUrl: "/admin" },
  ]) {
    globalThis.fetch = async () => Response.json({ ...info, ...patch });
    expect((await guestApi.info("abc")).ok).toBe(false);
  }
  globalThis.fetch = async () => Response.json(info);
  expect((await guestApi.info("abc")).ok).toBe(true);
});
test("opening a link only reads, continuing asks for a session and carries the pending flow", async () => {
  const calls: string[] = [];
  globalThis.fetch = async (path, init) => {
    calls.push(init?.method + " " + path);
    expect(init?.cache).toBe("no-store");
    return Response.json(
      init?.method === "GET"
        ? { app: "Example", email: "guest@example.org", sameBrowser: true, stay: info.stay }
        : { next: "request", status: "none", f: "flow" },
    );
  };
  expect((await guestApi.link("a&b")).ok).toBe(true);
  expect(calls).toEqual(["GET /api/v1/gateway/sign-in/link?token=a%26b"]);
  const answer = await guestApi.useLink("a&b", 0);
  expect(calls.at(-1)).toBe("POST /api/v1/gateway/sign-in/external/link");
  expect(answer.ok && answer.data).toEqual({ next: "request", status: "none", f: "flow" });
  expect(stepOfNext({ next: "request", status: "declined" })).toBe("cooldown");
  expect(stepOfNext({ next: "request", status: "pending" })).toBe("pending");
});
test("guest session expiration does not trigger member sign-in", async () => {
  globalThis.fetch = async () => Response.json({ error: "unauthorized" }, { status: 401 });
  expect(await guestApi.me()).toMatchObject({ ok: false, status: 401 });
});
