import { afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { AdminUser } from "../src/api/contract";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { NasAdminPage } from "../src/features/nas/admin-page";
import { NasAccountPage } from "../src/features/nas/account-page";
import type { NasConnection } from "../src/features/nas/connection-client";
import type { NasOverview } from "../src/features/nas/client";
import { NewUserView, wizardSteps } from "../src/features/users/components/new-user";
import { UserChangeForm } from "../src/features/users/components/user-views";
import { parseView, viewPath } from "../src/features/users/lib/views";

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});
const id = "11111111-1111-4111-8111-111111111111";
const user: AdminUser = {
  id,
  username: "member1",
  email: "member@example.org",
  displayName: "Member One",
  status: "PENDING",
  roles: ["member"],
  nasTier: null,
};
function render(children: ReactNode, client = new QueryClient()) {
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ReauthProvider userId={id}>{children}</ReauthProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
}

test("an account's tabs and its changes each round-trip through their own URLs", () => {
  for (const tab of ["overview", "roles", "security", "nas", "activity"] as const) {
    const view = { name: "user", id, tab } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
  for (const section of ["status", "username", "email", "mfa"] as const) {
    const view = { name: "section", id, section } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
  // The account's page is its 概覽 tab; old /nas and /roles links open those tabs.
  expect(viewPath({ name: "user", id, tab: "overview" })).toBe(`/admin/users/u/${id}`);
  expect(parseView(`/admin/users/u/${id}/nas`)).toEqual({ name: "user", id, tab: "nas" });
});

/** A query cache that already holds `/me/nas`, as the route prefetch leaves it. */
function withNas(configured: boolean) {
  const client = new QueryClient();
  client.setQueryData(["nas", "me"], { configured, account: null });
  return client;
}

test("new account is a stepper: details, roles, NAS access, then a review", () => {
  const html = render(<NewUserView onCreated={() => {}} />, withNas(true));
  for (const label of ["基本資料", "角色", "NAS 存取", "確認", "顯示名稱", "使用者名稱", "下一步"])
    expect(html).toContain(label);
  expect(html).not.toContain("建立帳號");
});

test("without a NAS connector the new-account wizard has no NAS step", () => {
  expect(wizardSteps(true).map((step) => step.key)).toEqual(["profile", "roles", "nas", "review"]);
  expect(wizardSteps(false).map((step) => step.key)).toEqual(["profile", "roles", "review"]);
  for (const client of [withNas(false), new QueryClient()]) {
    const html = render(<NewUserView onCreated={() => {}} />, client);
    for (const label of ["基本資料", "角色", "確認"]) expect(html).toContain(label);
    expect(html).not.toContain("NAS");
  }
});

test("NAS editor shows saved desired permission even before activation without requiring supported Keyway roles", () => {
  for (const nasTier of [null, "MEMBER", "ADMIN"] as const) {
    const html = render(
      <UserChangeForm
        user={{ ...user, nasTier, roles: ["custom-role"] }}
        change="nas"
        currentUserId={id}
        onDone={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(html).toContain("待啟用帳號先保留權限");
    const selected = html
      .match(/<input\b[^>]*>/g)
      ?.filter((tag) => tag.includes('name="user-nas-tier"') && tag.includes('checked=""'));
    expect(selected).toHaveLength(1);
    expect(selected?.[0]).toContain(`value="${nasTier ?? "NONE"}"`);
  }
});

function nasData(automaticSync: boolean, appDeletedAt: string | null = null): NasOverview {
  return {
    configured: true,
    automaticSync,
    dsmUrl: "https://nas.example.org",
    smbPath: null,
    clientId: "nas",
    app: null,
    appDeletedAt,
    ssoMissing: [],
    connector: "keyway-sync",
    groups: [
      { tier: "MEMBER", groups: ["keyway-members"], accounts: 1 },
      { tier: "ADMIN", groups: ["keyway-members", "administrators"], accounts: 0 },
    ],
    items: [
      {
        userId: id,
        username: "demo_member1_1a2b3c4d",
        keywayUsername: "member1",
        displayName: "Member One",
        tier: "MEMBER",
        status: "ERROR",
        userStatus: "PENDING",
        version: 1,
        passwordSetAt: null,
        linked: false,
        nasUid: null,
        errorCode: "nas_unavailable",
      },
    ],
  };
}
function renderNas(pathname: string, data: NasOverview, connection?: NasConnection) {
  Object.defineProperty(globalThis, "window", {
    value: Object.assign(new EventTarget(), { location: { pathname } }),
    configurable: true,
  });
  const client = new QueryClient();
  client.setQueryData(["nas", "admin"], data);
  if (connection) client.setQueryData(["nas", "connection"], connection);
  return render(<NasAdminPage currentUserId="someone-else" />, client);
}

test("NAS list shows one status line, one notice and deep links; legacy URLs land on it", () => {
  for (const automaticSync of [true, false]) {
    for (const pathname of ["/admin/nas", "/admin/nas/new", `/admin/nas/u/${id}/group`]) {
      const html = renderNas(pathname, nasData(automaticSync));
      // The connection beside the title; sync and counts sit behind the title's ⓘ.
      expect(html).toContain("已連線");
      expect(html).toContain("1 個帳號同步失敗");
      expect(html).toContain(`href="/admin/nas/${id}"`);
      // 帳號 and 設定 are the section's tabs.
      expect(html).toContain('href="/admin/nas/settings"');
      expect(html).toContain('href="/admin/nas?state=ERROR"');
      // SSO setup and the group mapping live behind 設定.
      expect(html).not.toContain("設定 NAS 單一登入");
      expect(html).not.toContain("keyway-members");
      expect(html).not.toContain("nas_unavailable");
    }
  }
});

test("a NAS account opens as its own page with tier, groups, password and the failure in words", () => {
  const html = renderNas(`/admin/nas/${id}`, nasData(true));
  expect(html).toContain("demo_member1_1a2b3c4d");
  expect(html).toContain('role="radiogroup" aria-label="NAS 身分"');
  expect(html).toContain("keyway-members");
  expect(html).toContain("尚未設定");
  expect(html).toContain("連不上 NAS。系統會自動重試。");
  expect(html).toContain(`href="/admin/users/u/${id}"`);
  expect(html).not.toContain("nas_unavailable");
});

function connectionOf(source: "database" | "none" | "env"): NasConnection {
  const connected = source !== "none";
  return {
    source,
    configured: connected,
    editable: source !== "env",
    origin: connected ? "https://nas.example.org:5001" : null,
    username: connected ? "keyway-sync" : null,
    passwordSaved: connected,
    trust: connected
      ? {
          mode: "pinned",
          sha256: "AB".repeat(32),
          subject: "CN=nas.example.org",
          issuer: "CN=Example CA",
          validFrom: "2026-01-01T00:00:00.000Z",
          validTo: "2027-01-01T00:00:00.000Z",
          serverName: null,
        }
      : null,
    automaticSync: false,
    connectedAt: connected ? "2026-12-01T00:00:00.000Z" : null,
    problem: null,
    dsmUrl: "https://nas.example.org/",
    sso: {
      issuer: null,
      discoveryUrl: null,
      clientId: "nas",
      redirectUri: null,
      scopes: "openid profile email",
      usernameClaim: "preferred_username",
    },
    groups: { member: "keyway-members", admin: "administrators" },
    accountAdvice:
      "請為 Keyway 另建專用的 DSM 管理員帳號，不要使用個人帳號；此帳號不要開啟兩步驟驗證。",
  };
}

test("NAS settings hold the connection, single sign-on setup and the group mapping", () => {
  const html = renderNas("/admin/nas/settings", nasData(false), connectionOf("database"));
  for (const text of [
    "連線",
    "https://nas.example.org:5001",
    "keyway-sync",
    "自動同步",
    "測試連線",
    "編輯連線",
    "中斷連線",
    "設定 NAS 單一登入",
    "administrators",
  ])
    expect(html).toContain(text);
});

test("not connected, the connection is one action; env-managed reads without edit actions", () => {
  const none = renderNas("/admin/nas/settings", nasData(false), connectionOf("none"));
  expect(none).toContain("連接 NAS");
  expect(none).not.toContain("中斷連線");
  const env = renderNas("/admin/nas/settings", nasData(false), connectionOf("env"));
  expect(env).toContain("由環境變數設定");
  expect(env).not.toContain("中斷連線");
  expect(env).not.toContain("編輯連線");
  expect(env).not.toContain(".env");
});

test("a NAS app deleted from the directory is recreated from NAS settings, with the new secret", () => {
  const deleted = nasData(true, "2026-12-01T00:00:00.000Z");
  const list = renderNas("/admin/nas", deleted);
  expect(list).toContain("NAS 登入已刪除，需要重新建立。");
  const html = renderNas("/admin/nas/settings", deleted);
  for (const text of [
    "重新建立 NAS 登入",
    "已從應用目錄刪除",
    "重新建立會產生新的 Client secret：到「設定與憑證」複製，填回 DSM。",
  ])
    expect(html).toContain(text);
  expect(html).not.toContain("設定 NAS 單一登入");
  // Never set up: the first setup, without the secret line.
  const fresh = renderNas("/admin/nas/settings", nasData(true));
  expect(fresh).toContain("設定 NAS 單一登入");
  expect(fresh).not.toContain("重新建立");
});

test("linked NAS accounts keep the DSM UID and local permissions, including pending members", () => {
  const data = nasData(true);
  const item = data.items[0]!;
  Object.assign(item, { linked: true, nasUid: 1047, status: "APPLYING", errorCode: null });
  const list = renderNas("/admin/nas", data);
  expect(list).toContain("UID 1047");
  expect(list).toContain("待啟用");
  const detail = renderNas(`/admin/nas/${id}`, data);
  for (const text of ["DSM UID", "1047", "由 DSM 管理", "原 NAS 帳號維持不變", "NAS 存取"])
    expect(detail).toContain(text);
  for (const text of ['aria-label="NAS 身分"', "keyway-members", "尚未設定", "自動開通"])
    expect(detail).not.toContain(text);
});

test("linked accounts cannot reach password controls or vault through a bookmarked password URL", () => {
  for (const pathname of ["/account/nas", "/account/nas/password"]) {
    Object.defineProperty(globalThis, "window", {
      value: Object.assign(new EventTarget(), { location: { pathname } }),
      configurable: true,
    });
    const data = nasData(true);
    const client = new QueryClient();
    client.setQueryData(["nas", "me"], {
      configured: true,
      dsmUrl: data.dsmUrl,
      smbPath: null,
      account: {
        ...data.items[0],
        linked: true,
        nasUid: 1047,
        status: "ACTIVE",
        passwordSetAt: "2026-12-01T00:00:00.000Z",
      },
    });
    const html = render(<NasAccountPage />, client);
    for (const text of ["DSM UID", "1047", "沿用原有 SMB 密碼", "開啟 NAS 網頁版"])
      expect(html).toContain(text);
    for (const text of ["直接登入", "更換 SMB 密碼", "設定 SMB 密碼", "查看密碼", "加密保存"])
      expect(html).not.toContain(text);
  }
});

function renderPersonalNas(
  pathname: string,
  options: { linked: boolean; passwordEnabled?: boolean; setAt?: string; status?: string },
) {
  Object.defineProperty(globalThis, "window", {
    value: Object.assign(new EventTarget(), { location: { pathname } }),
    configurable: true,
  });
  const data = nasData(true);
  const client = new QueryClient();
  client.setQueryData(["nas", "me"], {
    configured: true,
    dsmUrl: data.dsmUrl,
    smbPath: "\\\\nas.example.test\\home",
    passwordEnabled: options.passwordEnabled,
    account: {
      ...data.items[0],
      linked: options.linked,
      nasUid: 1047,
      status: options.status ?? "ACTIVE",
      passwordSetAt: options.setAt ?? null,
    },
  });
  return render(<NasAccountPage />, client);
}

test("the NAS overview keeps original credentials and only offers the granted password actions", () => {
  const overview = "/account/nas";
  const form = overview + "/password";
  const linked = { linked: true, passwordEnabled: true };
  const html = renderPersonalNas(overview, linked);
  for (const text of [
    "複製NAS 帳號",
    "伺服器位址",
    "掛載步驟",
    "更換 SMB 密碼",
    "原有密碼仍可使用",
    "data-app-launch-row",
  ])
    expect(html).toContain(text);
  for (const text of ["尚未設定", "設定 SMB 密碼", "用 Passkey 顯示密碼"])
    expect(html).not.toContain(text);
  const saved = { ...linked, setAt: "2026-12-01T00:00:00.000Z" };
  expect(renderPersonalNas(overview, saved)).toContain("用 Passkey 顯示密碼");
  expect(renderPersonalNas(overview, { ...saved, status: "DISABLED" })).not.toContain(
    "用 Passkey 顯示密碼",
  );
  for (const pathname of [overview, form]) {
    const locked = renderPersonalNas(pathname, { ...saved, passwordEnabled: false });
    expect(locked).toContain("沿用原有 SMB 密碼");
    expect(locked).not.toContain("用 Passkey 顯示密碼");
    expect(locked).not.toContain("產生並設定新密碼");
  }
  expect(renderPersonalNas(overview, { linked: false })).toContain("設定 SMB 密碼");
  for (const options of [linked, { linked: false }]) {
    const page = renderPersonalNas(form, options);
    for (const text of ["產生並設定新密碼", "自己輸入密碼", "Passkey"])
      expect(page).toContain(text);
  }
});
