import { afterEach, expect, test } from "bun:test";
import { createUser, updateUser } from "../src/api/client";
import { getNasOverview } from "../src/features/nas/client";
import { ReauthCancelled, withReauth } from "../src/features/account/reauth/reauth-context";
import { errorMessage } from "../src/lib/errors";
import { queryClient } from "../src/lib/query-client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  queryClient.clear();
});
const user = {
  id: "user-1",
  username: "member1",
  email: "member@example.org",
  displayName: "Member One",
  status: "PENDING",
  roles: ["member"],
};

test("create keeps each desired NAS tier on a pending account without calling manual provisioning", async () => {
  for (const nasTier of [null, "MEMBER", "ADMIN"] as const) {
    const calls: Array<{ path: string; method: string | undefined; body: unknown }> = [];
    globalThis.fetch = async (path, options) => {
      calls.push({
        path: String(path),
        method: options?.method,
        body: JSON.parse(String(options?.body)),
      });
      return Response.json({
        ...user,
        nasTier,
        inviteLink: {
          url: "https://keyway.example.org/invite/x",
          expiresAt: "2026-12-07T00:00:00.000Z",
          emailed: null,
        },
      });
    };
    const input = {
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      roles: ["member"] as Array<"member">,
      nasTier,
    };
    const result = await createUser(input);
    expect(calls).toEqual([{ path: "/api/v1/admin/users", method: "POST", body: input }]);
    expect(result.status).toBe("PENDING");
    expect(result.nasTier).toBe(nasTier);
  }
});

test("NAS edit retries once after reauth with the exact expected tier, including null", async () => {
  for (const [nasTier, expectedNasTier] of [
    ["ADMIN", null],
    ["MEMBER", "ADMIN"],
    [null, "MEMBER"],
  ] as const) {
    const bodies: unknown[] = [];
    let asks = 0;
    globalThis.fetch = async (path, options) => {
      expect(String(path)).toBe("/api/v1/admin/users/user-1");
      expect(options?.method).toBe("PATCH");
      bodies.push(JSON.parse(String(options?.body)));
      return bodies.length === 1
        ? Response.json({ error: "recent_login_required" }, { status: 403 })
        : Response.json({ ...user, nasTier });
    };
    const input = { nasTier, expectedNasTier };
    const result = await withReauth(
      () => updateUser(user.id, input),
      async () => (asks++, true),
    );
    expect(bodies).toEqual([input, input]);
    expect(asks).toBe(1);
    expect(result.nasTier).toBe(nasTier);
  }
});

test("cancelled reauth and a stale NAS edit never retry or replace expectedNasTier", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: "recent_login_required" }, { status: 403 });
  };
  const action = () => updateUser(user.id, { nasTier: null, expectedNasTier: "ADMIN" });
  await expect(withReauth(action, async () => false)).rejects.toBeInstanceOf(ReauthCancelled);
  expect(calls).toBe(1);
  calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: "concurrent_change" }, { status: 409 });
  };
  let asks = 0;
  const failure = await withReauth(action, async () => (asks++, true)).catch(
    (error: unknown) => error,
  );
  expect(errorMessage(failure, "fallback")).toBe("帳號設定已被更新，請重新載入後再修改。");
  expect(calls).toBe(1);
  expect(asks).toBe(0);
});

test("overview requires a real automaticSync boolean and performs only GET", async () => {
  const overview = {
    configured: true,
    dsmUrl: "https://nas.example.org",
    smbPath: null,
    clientId: "nas",
    app: null,
    appDeletedAt: null,
    ssoMissing: [],
    connector: null,
    groups: [],
    items: [],
  };
  for (const automaticSync of [true, false]) {
    globalThis.fetch = async (path, options) => {
      expect(String(path)).toBe("/api/v1/admin/nas");
      expect(options?.method ?? "GET").toBe("GET");
      return Response.json({ ...overview, automaticSync });
    };
    expect((await getNasOverview()).automaticSync).toBe(automaticSync);
  }
  for (const automaticSync of [undefined, "true", 1, null]) {
    globalThis.fetch = async () => Response.json({ ...overview, automaticSync });
    await expect(getNasOverview()).rejects.toThrow("API 回應格式不符");
  }
});
