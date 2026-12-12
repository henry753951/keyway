import { expect, test } from "bun:test";
import {
  parseAdminApps,
  parseApps,
  parseDirectoryApps,
  parseAudit,
  parseMe,
  parsePasskeys,
  parseSessions,
  parseUsers,
} from "../src/api/contract";

test("accepts the API core's user and array response shapes", () => {
  const user = {
    id: "user-1",
    username: "henry",
    email: "henry@example.org",
    displayName: "Henry",
    status: "ACTIVE",
    roles: ["admin"],
  };
  expect(parseMe(user).status).toBe("ACTIVE");
  expect(parseUsers([user])).toHaveLength(1);
  expect(
    parseApps([
      {
        id: "app-1",
        slug: "docs",
        name: "Docs",
        description: "",
        category: "文件",
        type: "BOOKMARK",
        url: "https://example.org/docs",
      },
    ]),
  ).toHaveLength(1);
});

test("rejects unsafe application URLs at the API boundary", () => {
  expect(() =>
    parseApps([
      {
        id: "app-1",
        name: "Unsafe",
        description: "",
        category: "研究",
        url: "javascript:alert(1)",
        slug: "unsafe",
        type: "BOOKMARK",
      },
    ]),
  ).toThrow("應用網址不安全");
});

test("rejects incomplete session data", () => {
  expect(() => parseMe({ id: "u-1", roles: ["admin"] })).toThrow("API 回應格式不符");
});

test("accepts safe Passkey metadata and rejects incomplete records", () => {
  const passkey = {
    id: "key-1",
    nickname: null,
    provider: null,
    deviceType: "multiDevice",
    backedUp: true,
    createdAt: "2026-09-26T00:00:00.000Z",
    lastUsedAt: null,
  };
  expect(parsePasskeys([passkey])).toEqual([passkey]);
  const named = {
    ...passkey,
    nickname: "工作用 Windows",
    provider: { name: "Windows Hello", kind: "platform" },
  };
  expect(parsePasskeys([named])).toEqual([named]);
  expect(() => parsePasskeys([{ ...passkey, backedUp: undefined }])).toThrow("API 回應格式不符");
  expect(() => parsePasskeys([{ ...named, provider: { name: "X", kind: "anything" } }])).toThrow(
    "API 回應格式不符",
  );
});

test("accepts session metadata and rejects unknown login methods", () => {
  const session = {
    id: "session-1",
    authMethod: "INVITE",
    approvedBy: null,
    acceptsSignInRequests: true,
    device: "Chrome · macOS",
    ipAddress: "127.0.0.1",
    createdAt: "2026-09-26T00:00:00.000Z",
    expiresAt: "2026-09-27T00:00:00.000Z",
    current: true,
  };
  expect(parseSessions([session])).toEqual([session]);
  const approved = {
    ...session,
    authMethod: "DEVICE",
    approvedBy: "Firefox",
    acceptsSignInRequests: false,
  };
  expect(parseSessions([approved])).toEqual([approved]);
  expect(() => parseSessions([{ ...session, authMethod: "UNKNOWN" }])).toThrow("API 回應格式不符");
});

test("accepts current admin app and audit shapes", () => {
  const app = {
    id: "app-1",
    slug: "docs",
    name: "Docs",
    description: "",
    category: "文件",
    type: "BOOKMARK",
    url: "https://example.org/docs",
    enabled: false,
    listed: false,
    requiresNasAccount: false,
    oidcClientId: null,
    roles: ["member"],
    sortOrder: 0,
    directoryRoles: ["admin"],
    maintenance: null,
    iconId: null,
    iconPreset: null,
    owner: null,
    mine: false,
    section: "category",
    managedBy: null,
    links: [],
    ssoApplicationId: null,
    routeApplicationId: null,
    linkable: false,
    updatedAt: "2026-09-26T00:00:00.000Z",
  };
  expect(parseAdminApps([app])[0]?.enabled).toBe(false);
  expect(parseAdminApps([app])[0]?.roles).toEqual(["member"]);
  expect(parseAdminApps([app])[0]?.directoryRoles).toEqual(["admin"]);
  expect(parseAdminApps([app])[0]?.iconId).toBeNull();
  expect(parseAdminApps([app])[0]?.owner).toBeNull();
  const owner = { kind: "person", id: "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f", name: "王小明" };
  expect(parseAdminApps([{ ...app, owner }])[0]?.owner).toEqual(owner);
  expect(() => parseAdminApps([{ ...app, owner: undefined }])).toThrow();
  expect(() => parseAdminApps([{ ...app, iconId: "../private" }])).toThrow();
  expect(() => parseAdminApps([{ ...app, iconId: undefined }])).toThrow();
  expect(() => parseAdminApps([{ ...app, directoryRoles: undefined }])).toThrow();
  expect(parseAdminApps([app])[0]?.maintenance).toBeNull();
  const notice = { reason: "儲存服務維護", alternativeUrl: "https://docs.example.org/" };
  const entry = { ...app, favorite: false, lastOpenedAt: null, maintenance: notice };
  expect(parseDirectoryApps([entry])[0]?.maintenance).toEqual(notice);
  expect(parseAdminApps([entry])[0]?.maintenance).toEqual(notice);
  for (const maintenance of [
    undefined,
    { ...notice, alternativeUrl: "javascript:alert(1)" },
    { reason: "維護" },
  ]) {
    expect(() => parseDirectoryApps([{ ...entry, maintenance }])).toThrow();
  }
  const event = {
    id: "event-1",
    actorId: null,
    actorName: null,
    action: "user.create",
    targetType: "user",
    targetId: "user-1",
    outcome: "success",
    createdAt: "2026-09-26T00:00:00.000Z",
  };
  expect(parseAudit([event])[0]?.actorId).toBeNull();
  expect(parseAudit([{ ...event, actorName: "Audit admin" }])[0]?.actorName).toBe("Audit admin");
  expect(() => parseAudit([{ ...event, actorName: undefined }])).toThrow();
});
