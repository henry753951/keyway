import { expect, test } from "bun:test";
import {
  filterNasItems,
  nasQueryDefaults,
  normalizeNasQuery,
  type NasItem,
} from "../src/features/nas/admin-model";
import {
  normalizeUserQuery,
  userFilters,
  userList,
  userQueryDefaults,
} from "../src/features/users/lib/user-list";

test("帳號: unknown URL values fall back; defaults are left out of the API call", () => {
  const query = normalizeUserQuery({
    ...userQueryDefaults,
    status: "nope" as never,
    role: "Admin!",
    passkey: "no",
    sort: "name",
  });
  expect(query).toEqual({ ...userQueryDefaults, passkey: "no", sort: "name" });
  expect(userFilters(query)).toEqual({ passkey: "no", sort: "name" });
  expect(userFilters(userQueryDefaults)).toEqual({});
  // The plain list shares the route prefetch's cache entry.
  expect(userList({ ...userQueryDefaults }).queryKey).toEqual(userList("").queryKey);
});

test("NAS 帳號: tier and state filter, problems first unless sorted by name", () => {
  const item = (name: string, extra: Partial<NasItem>): NasItem => ({
    userId: name,
    username: `kw_${name}`,
    keywayUsername: name,
    displayName: name,
    tier: "MEMBER",
    status: "ACTIVE",
    userStatus: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    linked: false,
    nasUid: null,
    errorCode: null,
    ...extra,
  });
  const items = [item("b", {}), item("a", { tier: "ADMIN" }), item("c", { status: "ERROR" })];
  const names = (query: Partial<typeof nasQueryDefaults>) =>
    filterNasItems(items, { ...nasQueryDefaults, ...query }).map((entry) => entry.displayName);
  expect(names({})).toEqual(["c", "a", "b"]);
  expect(names({ sort: "name" })).toEqual(["a", "b", "c"]);
  expect(names({ tier: "ADMIN" })).toEqual(["a"]);
  expect(names({ state: "ERROR" })).toEqual(["c"]);
  expect(normalizeNasQuery({ ...nasQueryDefaults, state: "x" as never }).state).toBe("all");
});

test("管理總覽: pending accounts and accounts without a Passkey link to their fix", async () => {
  const { consoleAttention } = await import("../src/features/overview/model");
  const items = consoleAttention({ pendingUsers: 2, passkeyless: 3, sync: null });
  expect(items.map((item) => [item.id, item.href])).toEqual([
    ["pending-users", "/admin/users?status=PENDING"],
    ["passkeyless", "/admin/users?status=ACTIVE&passkey=no"],
  ]);
});

test("管理總覽 links alert groups to status and keeps routine sign-ins out of recent activity", async () => {
  const { consoleAttention, importantActivity } = await import("../src/features/overview/model");
  const items = consoleAttention({
    pendingUsers: null,
    sync: null,
    alerts: [{ severity: "critical" }],
    down: 1,
  });
  expect(items.map((item) => [item.id, item.href, item.tone])).toEqual([
    ["alerts", "/status", "bad"],
    ["down", "/status", "bad"],
  ]);
  const events = [
    { action: "auth.login", outcome: "success" },
    { action: "user.update", outcome: "success" },
    { action: "auth.login", outcome: "failure" },
  ] as const;
  expect(importantActivity(events)).toEqual(events.slice(1));
});
