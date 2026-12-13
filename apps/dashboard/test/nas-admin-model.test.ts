import { expect, test } from "bun:test";
import type { NasOverview } from "../src/features/nas/client";
import {
  matchesNasFilter,
  nasQueryDefaults,
  filterNasItems,
  nasNotice,
  nasViewPath,
  parseNasView,
  sortNasItems,
  type NasItem,
} from "../src/features/nas/admin-model";

const id = "11111111-1111-4111-8111-111111111111";
const item = (extra: Partial<NasItem> = {}): NasItem => ({
  userId: id,
  username: "kw_ada_1a2b3c4d",
  keywayUsername: "ada",
  displayName: "Ada",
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
const overview = (extra: Partial<NasOverview> = {}): NasOverview => ({
  configured: true,
  automaticSync: true,
  dsmUrl: "https://nas.example.org",
  smbPath: null,
  clientId: "nas",
  app: { id, enabled: true, clientId: "nas", roles: [] },
  appDeletedAt: null,
  ssoMissing: [],
  groups: [],
  connector: "keyway",
  items: [item()],
  ...extra,
});

test("NAS pages round-trip through their URLs; unknown paths fall back to the list", () => {
  for (const view of [
    { name: "list" },
    { name: "account", id },
    { name: "settings" },
    { name: "sso" },
    { name: "sso-edit" },
  ] as const)
    expect(parseNasView(nasViewPath(view))).toEqual(view);
  expect(parseNasView("/admin/nas/not-a-user")).toEqual({ name: "list" });
  expect(parseNasView(`/admin/nas/u/${id}/group`)).toEqual({ name: "list" });
});

test("filters pick tiers and failures; search matches names and both usernames", () => {
  const admin = item({ tier: "ADMIN" });
  const failed = item({ status: "ERROR" });
  expect(matchesNasFilter(admin, "admin", "")).toBe(true);
  expect(matchesNasFilter(admin, "member", "")).toBe(false);
  expect(matchesNasFilter(failed, "problem", "")).toBe(true);
  expect(matchesNasFilter(admin, "problem", "")).toBe(false);
  for (const query of ["ad", "ADA", "1a2b"])
    expect(matchesNasFilter(admin, "all", query)).toBe(true);
  expect(matchesNasFilter(admin, "all", "bob")).toBe(false);
});

test("failures come first and switched-off accounts last", () => {
  const sorted = sortNasItems([
    item({ displayName: "Off", status: "DISABLED" }),
    item({ displayName: "Bea" }),
    item({ displayName: "Broken", status: "ERROR" }),
    item({ displayName: "Al" }),
  ]).map((row) => row.displayName);
  expect(sorted).toEqual(["Broken", "Al", "Bea", "Off"]);
});

test("at most one notice, the most pressing first, and none when all is well", () => {
  expect(nasNotice(overview())).toBeNull();
  expect(
    nasNotice(overview({ configured: false, items: [item({ status: "ERROR" })] }))?.action,
  ).toBe("settings");
  expect(nasNotice(overview({ items: [item({ status: "ERROR" })], automaticSync: false }))).toEqual(
    {
      text: "1 個帳號同步失敗",
      action: "problems",
    },
  );
  expect(nasNotice(overview({ automaticSync: false }))?.action).toBe("settings");
  expect(nasNotice(overview({ app: null }))?.text).toContain("單一登入");
  // Deleted from the app directory: sign-in is down, so it outranks failures and sync.
  const deleted = overview({
    app: null,
    appDeletedAt: "2026-12-01T00:00:00.000Z",
    automaticSync: false,
    items: [item({ status: "ERROR" })],
  });
  expect(nasNotice(deleted)).toEqual({
    text: "NAS 登入已刪除，需要重新建立。",
    action: "settings",
  });
});

test("the linked UID is searchable and pending accounts do not appear under active", () => {
  const linked = item({ linked: true, nasUid: 2345, userStatus: "PENDING" });
  expect(matchesNasFilter(linked, "all", "2345")).toBe(true);
  expect(filterNasItems([linked], { ...nasQueryDefaults, state: "PENDING" })).toEqual([linked]);
  expect(filterNasItems([linked], { ...nasQueryDefaults, state: "ACTIVE" })).toEqual([]);
});
