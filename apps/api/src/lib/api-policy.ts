import { rateLimit, type RateLimit } from "./rate-limit.ts";

/**
 * The Keyway API's one policy table: which category each operation belongs to, who may call it,
 * which API-token scope (if any) it accepts, and its rate limits. Only operations that send mail
 * or create notifications get new limits; the few limits features already had stay as they were.
 * The API guard enforces it (API-token scopes, policy limits) and the OpenAPI document is written
 * from it, so the docs never disagree with what runs. Tune limits here.
 */

// ── Rate limits ──────────────────────────────────────────────────────────────────────────

/** What a limit counts by, as the docs say it. */
/** "account": a typed email or username, whether or not an account has it. */
export type LimitKey = "route" | "user" | "ip" | "site" | "account";
export type Limit = RateLimit & {
  key: LimitKey;
  /**
   * "policy": the API guard counts it before the handler runs. "handler": the feature counts it
   * itself (it needs the body or a lookup); listed here so the number lives in one place and the
   * docs can show it.
   */
  enforce: "policy" | "handler";
  /** It guards something that sends mail or creates notifications. */
  sends?: boolean;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const limit = (
  name: string,
  max: number,
  windowMs: number,
  key: LimitKey,
  enforce: Limit["enforce"] = "handler",
  sends = false,
): Limit => ({ ...rateLimit(name, max, windowMs), key, enforce, ...(sends ? { sends } : {}) });
/** A limit on something that sends mail or creates notifications. */
const sending = (
  name: string,
  max: number,
  windowMs: number,
  key: LimitKey,
  enforce: Limit["enforce"] = "handler",
) => limit(name, max, windowMs, key, enforce, true);

export const LIMITS = {
  tokenRotation: limit("token-rotation", 30, HOUR, "user"),
  // Sends mail or creates notifications. The announcements feature counts its own limits, in
  // the posting transaction (a failed post never counts).
  announcementMemberDay: sending("announcement-member-day", 5, DAY, "user"),
  announcementPerHour: sending("announcement-post-hour", 10, HOUR, "user"),
  announcementPerDay: sending("announcement-post-day", 30, DAY, "user"),
  announcementSite: sending("announcement-post-site", 60, DAY, "site"),
  oauthStart: limit("oauth-start", 30, 10 * MINUTE, "ip"),
  passkeyOptions: limit("passkey-options", 600, MINUTE, "ip"),
  mfaFailures: limit("signin-mfa-failure", 10, HOUR, "user"),
  signInApprovalStart: sending("signin-approval-start", 30, 10 * MINUTE, "ip"),
  signInApprovalMail: sending("signin-approval-mail", 30, 10 * MINUTE, "ip"),
  signInApprovalAsk: sending("signin-approval-ask", 30, 10 * MINUTE, "ip"),
  signInApprovalPoll: limit("signin-approval-poll", 600, 10 * MINUTE, "ip"),
  signInApprovalOptions: limit("signin-approval-options", 10, MINUTE, "user"),
  automationChallenge: limit("automation-challenge", 30, MINUTE, "user"),
  guestInvite: sending("guest-invite", 20, HOUR, "user", "policy"),
  guestInviteRoute: sending("guest-invite-route", 50, DAY, "route", "policy"),
  guestStart: sending("guest-start", 10, 10 * MINUTE, "ip"),
  guestCheck: sending("guest-check", 30, 10 * MINUTE, "ip"),
  accessRequest: sending("access-request", 20, HOUR, "ip"),
  cliDeviceAddress: sending("cli-device-address", 10, MINUTE, "ip"),
  cliDeviceSession: sending("cli-device-session", 10, MINUTE, "user"),
  emailStart: sending("email-start", 30, 10 * MINUTE, "ip"),
  emailVerify: sending("email-verify", 60, 10 * MINUTE, "ip"),
  notificationTest: sending("notification-test", 1, 30_000, "user"),
  memberInvite: sending("member-invite", 20, HOUR, "user", "policy"),
  /** Administrator changes that notify the people affected (roles, owners, Email, two-step). */
  adminNotice: sending("admin-notice", 120, HOUR, "user", "policy"),

  // Sign-in protection (features/sign-in-protection): per-address limits (emailStart,
  // emailVerify) count only addresses outside the trusted networks; going past one blocks the
  // address for 15 min, then 1 h, then 24 h. When Turnstile cannot be checked,
  // SIGN_IN_STRICT_DIVISOR divides them.
  /** Wrong codes for one typed email or username, across codes: past it the account waits. */
  signInAccountFailures: limit("sign-in-account-failures", 10, HOUR, "account"),

  // Limits features already had, kept as they were.
  notificationAct: limit("notification-act", 30, 10 * MINUTE, "ip"),
  notificationActAll: limit("notification-act-all", 600, 10 * MINUTE, "site"),
  notificationArchive: limit("notification-archive", 60, MINUTE, "user"),
  iconUpload: limit("icon-upload", 5, MINUTE, "user"),
  iconUploadAll: limit("icon-upload-all", 20, MINUTE, "site"),
  ssoRequest: limit("sso-request", 10, MINUTE, "user"),
  destination: limit("destination", 60, MINUTE, "ip"),
  clientSlow: limit("client-slow", 20, MINUTE, "user"),
  customHostCheck: limit("custom-host-check", 20, MINUTE, "user"),
  clientError: limit("client-error", 5, MINUTE, "user"),
  nasRequest: limit("nas-request", 12, MINUTE, "user"),
  nasStrength: limit("nas-strength", 20, MINUTE, "user"),
  /** DSM certificate probes and connection tests: each makes Keyway connect to the NAS. */
  nasConnectionProbe: limit("nas-connection-probe", 10, 10 * MINUTE, "user"),
  nasConnectionTest: limit("nas-connection-test", 10, 10 * MINUTE, "user"),
  /** Saving, disconnecting and switching automatic sync. */
  nasConnectionChange: limit("nas-connection-change", 20, HOUR, "user"),
} as const satisfies Record<string, Limit>;
export type LimitName = keyof typeof LIMITS;

/** Per-address sign-in limits are divided by this while Turnstile cannot be checked. */
export const SIGN_IN_STRICT_DIVISOR = 3;
/** How long a block lasts: the first in 24 hours, the second, the third and later. */
export const SIGN_IN_BLOCK_STEPS_MS = [15 * MINUTE, HOUR, DAY] as const;

// ── API token scopes ─────────────────────────────────────────────────────────────────────

export const API_SCOPES = [
  "profile:read",
  "apps:read",
  "apps:write",
  "guests:write",
  "notifications:read",
  "notifications:write",
  "announcements:read",
  "announcements:write",
] as const;
export type ApiScopeName = (typeof API_SCOPES)[number];

/** What each scope allows, for the docs and the token screens. */
export const SCOPE_LABELS: Record<ApiScopeName, { label: string; detail: string }> = {
  "profile:read": { label: "讀取個人資料", detail: "我的帳號資料與登入裝置清單" },
  "apps:read": { label: "讀取應用", detail: "我能開啟與我負責的應用、路由" },
  "guests:write": { label: "管理外部人員", detail: "管理我負責的服務的外部人員、存取規則與申請" },
  "apps:write": {
    label: "管理我負責的應用",
    detail: "修改我負責的應用與它們的路由、連結、圖示；不含 SSO 密鑰與服務權杖",
  },
  "notifications:read": { label: "讀取通知", detail: "通知清單與未讀數" },
  "notifications:write": { label: "標示通知", detail: "標為已讀、刪除、封存已讀" },
  "announcements:read": { label: "讀取公告", detail: "公告清單與內容" },
  "announcements:write": { label: "發佈公告", detail: "發佈、修改、刪除公告；仍需有發佈權限" },
};

/** Stored enum values (Prisma ApiScope) ↔ the names people and docs use. */
export const scopeToDb = (scope: ApiScopeName) =>
  scope.toUpperCase().replace(":", "_") as Uppercase<string>;
export const scopeFromDb = (value: string): ApiScopeName | null => {
  const name = value.toLowerCase().replace("_", ":");
  return (API_SCOPES as readonly string[]).includes(name) ? (name as ApiScopeName) : null;
};

// ── Categories ───────────────────────────────────────────────────────────────────────────

/** OpenAPI tags in the order the docs list them. */
export const TAGS = [
  { name: "外部人員", description: "管理自架服務的外部人員及存取申請。" },
  { name: "帳號", description: "自己的帳號資料、登入裝置與登入方式。" },
  { name: "應用", description: "我能開啟的應用，以及我負責的應用的設定。" },
  { name: "路由與閘道", description: "自架服務的路由：建立、修改、探測與歷史。" },
  {
    name: "權杖",
    description:
      "API 權杖讓腳本呼叫這份 API；路由存取權杖讓程式通過路由的登入保護。兩者都只能在瀏覽器裡建立。",
  },
  { name: "應用目錄 API", description: "自架服務以服務權杖讀取「誰能開啟這個應用」。" },
  { name: "通知", description: "站內通知、通知偏好與推播訂閱。" },
  { name: "公告", description: "公告的閱讀與發佈。" },
  { name: "服務狀態", description: "服務狀態及管理員專用歷史紀錄。" },
  { name: "管理", description: "管理員專用：成員、稽核、同步與系統狀態。" },
  { name: "內部", description: "Keyway 自己的頁面與服務使用，不在公開文件中。" },
] as const;
export type TagName = (typeof TAGS)[number]["name"];

// ── Callers ──────────────────────────────────────────────────────────────────────────────

/** How an operation can be called; the docs name each one. */
export type Caller =
  | "cli"
  | "browser" // the Keyway session cookie
  | "api_token" // a personal API token with the operation's scope
  | "route_token" // a route's service token (DIRECTORY)
  | "guest"
  | "alertmanager"
  | "gateway_agent"
  | "action_link" // a one-time link from a notification
  | "anyone";

export const CALLER_LABELS: Record<Caller, string> = {
  cli: "Keyway CLI",
  browser: "瀏覽器",
  api_token: "API 權杖",
  route_token: "服務權杖",
  guest: "外部人員",
  alertmanager: "Alertmanager",
  gateway_agent: "閘道代理",
  action_link: "通知中的一次性連結",
  anyone: "不需登入",
};

export type Policy = {
  tag: TagName;
  callers: readonly Caller[];
  /** The API-token scope it accepts; without one, API tokens are refused. */
  scope?: ApiScopeName;
  limits?: readonly LimitName[];
  /** Left out of the public docs. */
  internal?: boolean;
};

const S = ["browser"] as const;
const p = (
  tag: TagName,
  callers: readonly Caller[],
  extra: Omit<Policy, "tag" | "callers"> = {},
): Policy => ({ tag, callers, ...extra });
/** The browser, plus API tokens with `scope`. */
const scoped = (tag: TagName, scope: ApiScopeName, extra: Omit<Policy, "tag" | "callers"> = {}) =>
  p(tag, [...S, "cli", "api_token"], { scope, ...extra });
const internal = (callers: readonly Caller[], extra: Omit<Policy, "tag" | "callers"> = {}) =>
  p("內部", callers, { internal: true, ...extra });

/** Every operation, as "METHOD /path" with OpenAPI path parameters. */
export const POLICIES: Record<string, Policy> = {
  "POST /api/v1/cli/automation/challenge": p("帳號", ["anyone"], {
    limits: ["automationChallenge"],
  }),
  "POST /api/v1/admin/automation-accounts": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/automation-accounts/{id}": p("管理", S),
  "PUT /api/v1/admin/automation-accounts/{id}/key": p("管理", S),
  "POST /api/v1/admin/automation-accounts/{id}/revoke": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/cli/config": p("帳號", ["anyone"]),
  "GET /api/v1/me/cli-sessions": p("帳號", ["browser", "cli"]),
  "POST /api/v1/me/cli-sessions/{id}/revoke": p("帳號", ["browser", "cli"]),
  "GET /api/v1/admin/app-routes/{id}/externals": scoped("外部人員", "guests:write"),
  "PUT /api/v1/admin/app-routes/{id}/externals": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/externals/patterns": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/externals/patterns/{patternId}/delete": scoped(
    "外部人員",
    "guests:write",
  ),
  "GET /api/v1/admin/app-routes/{id}/guests": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests": scoped("外部人員", "guests:write", {
    limits: ["guestInvite", "guestInviteRoute"],
  }),
  "PATCH /api/v1/admin/app-routes/{id}/guests/{grantId}": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/revoke": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/restore": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/sessions/revoke": scoped(
    "外部人員",
    "guests:write",
  ),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/delete": scoped("外部人員", "guests:write"),
  "GET /api/v1/admin/app-routes/{id}/access-requests": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/access-requests/{requestId}/approve": scoped(
    "外部人員",
    "guests:write",
  ),
  "POST /api/v1/admin/app-routes/{id}/access-requests/{requestId}/decline": scoped(
    "外部人員",
    "guests:write",
  ),
  "GET /api/v1/gateway/sign-in": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/start": internal(["guest"], { limits: ["guestStart"] }),
  "POST /api/v1/gateway/sign-in/external/verify": internal(["guest"], { limits: ["guestCheck"] }),
  "GET /api/v1/gateway/sign-in/link": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/link": internal(["guest"], { limits: ["guestCheck"] }),
  "POST /api/v1/gateway/sign-in/external/continue": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/request": internal(["guest"], {
    limits: ["accessRequest"],
  }),
  "GET /api/v1/guest/me": internal(["guest"]),
  "POST /api/v1/guest/sign-out": internal(["guest"]),
  "GET /api/v1/admin/route-drafts/options": scoped("路由與閘道", "apps:read"),
  "GET /api/v1/admin/route-drafts": scoped("路由與閘道", "apps:read"),
  "POST /api/v1/admin/route-drafts": scoped("路由與閘道", "apps:write"),
  "POST /api/v1/admin/route-drafts/preview": scoped("路由與閘道", "apps:read"),
  "PATCH /api/v1/admin/route-drafts/{id}": scoped("路由與閘道", "apps:write"),
  "GET /health": internal(["anyone"]),

  // Sign-in and invitations: the Keyway pages only.
  "GET /api/v1/auth/email": internal(["anyone"]),
  "POST /api/v1/auth/email/start": internal(["browser"], { limits: ["emailStart"] }),
  "POST /api/v1/auth/email/verify": internal(["browser"], { limits: ["emailVerify"] }),
  // 用其他裝置核准登入: the new device's side.
  "POST /api/v1/auth/sign-in/start": internal(["browser"], { limits: ["signInApprovalStart"] }),
  "GET /api/v1/auth/sign-in/requests/{id}": internal(["browser"], {
    limits: ["signInApprovalPoll"],
  }),
  "POST /api/v1/auth/sign-in/requests/{id}/email": internal(["browser"], {
    limits: ["signInApprovalMail"],
  }),
  "POST /api/v1/auth/sign-in/requests/{id}/devices": internal(["browser"], {
    limits: ["signInApprovalAsk"],
  }),
  "GET /api/v1/me/sign-in-requests": internal(["browser"]),
  "GET /api/v1/me/sign-in-requests/{id}": internal(["browser"]),
  "POST /api/v1/me/sign-in-requests/{id}/options": internal(["browser"], {
    limits: ["signInApprovalOptions"],
  }),
  "POST /api/v1/me/sign-in-requests/{id}/approve": internal(["browser"]),
  "POST /api/v1/me/sign-in-requests/{id}/deny": internal(["browser"]),
  "GET /api/v1/me/security/device-approval": p("帳號", ["browser"]),
  "PUT /api/v1/me/security/device-approval": p("帳號", ["browser"]),
  "PUT /api/v1/me/sessions/current/sign-in-requests": p("帳號", ["browser"]),
  "PUT /api/v1/me/sessions/{id}/sign-in-requests": p("帳號", S),
  "POST /api/v1/auth/logout": internal(["browser"]),
  "POST /api/v1/auth/passkey/options": internal(["browser"], { limits: ["passkeyOptions"] }),
  "POST /api/v1/auth/passkey/verify": internal(["browser"]),
  "POST /api/v1/auth/mfa/verify": internal(["browser"], { limits: ["mfaFailures"] }),
  "GET /api/v1/auth/oauth/providers": internal(["anyone"]),
  "POST /api/v1/auth/oauth/{provider}/start": internal(["browser"], { limits: ["oauthStart"] }),
  "GET /api/v1/auth/destination": internal(["anyone"], { limits: ["destination"] }),
  "GET /api/v1/auth/destination/icon": internal(["anyone"], { limits: ["destination"] }),
  "GET /api/v1/invite/{token}": internal(["anyone"]),
  "POST /api/v1/invite/{token}/passkey/options": internal(["anyone"]),
  "POST /api/v1/invite/{token}/passkey/verify": internal(["anyone"]),

  // 帳號
  "GET /api/v1/status/monitoring": p("服務狀態", S),
  "GET /api/v1/status/monitoring/{id}": p("管理", S),
  "GET /api/v1/status/incidents": p("管理", S),
  "GET /api/v1/me/onboarding": p("帳號", S),
  "PUT /api/v1/me/onboarding": p("帳號", S),
  "GET /api/v1/version": scoped("帳號", "profile:read"),
  "POST /api/v1/internal/alerts": internal(["alertmanager"]),
  "GET /api/v1/admin/alerts/active": internal(S),
  "GET /api/v1/admin/notification-log": p("管理", S),
  "GET /api/v1/me/notification-log": scoped("通知", "notifications:read"),
  "GET /api/v1/me": scoped("帳號", "profile:read"),
  "GET /api/v1/me/sessions": scoped("帳號", "profile:read"),
  "POST /api/v1/me/sessions/revoke-all": p("帳號", S),
  "POST /api/v1/me/sessions/{id}/revoke": p("帳號", S),
  "GET /api/v1/me/email": p("帳號", S),
  "POST /api/v1/me/email": p("帳號", S),
  "POST /api/v1/me/email/verify": p("帳號", S),
  "GET /api/v1/me/personal-prefix": p("帳號", S),
  "GET /api/v1/me/personal-prefix/preview": p("帳號", S),
  "PATCH /api/v1/me/personal-prefix": p("帳號", S),
  "POST /api/v1/me/username": p("帳號", S),
  "POST /api/v1/me/client-diagnostics": internal(["browser"], { limits: ["clientSlow"] }),
  "POST /api/v1/admin/app-routes/custom-host-check": p("路由與閘道", S, {
    limits: ["customHostCheck"],
  }),
  "POST /api/v1/me/client-errors": internal(["browser"], { limits: ["clientError"] }),
  "GET /api/v1/me/app-consents": p("帳號", S),
  "POST /api/v1/me/app-consents/{id}/revoke": p("帳號", S),
  "GET /api/v1/me/passkeys": p("帳號", S),
  "PATCH /api/v1/me/passkeys/{id}": p("帳號", S),
  "POST /api/v1/me/passkeys/{id}/revoke": p("帳號", S),
  "POST /api/v1/me/passkeys/options": internal(["browser"]),
  "POST /api/v1/me/passkeys/verify": internal(["browser"]),
  "GET /api/v1/me/identities": p("帳號", S),
  "POST /api/v1/me/identities/{provider}/unlink": p("帳號", S),
  "GET /api/v1/me/mfa": p("帳號", S),
  "POST /api/v1/me/mfa/totp/setup": internal(["browser"]),
  "POST /api/v1/me/mfa/totp/confirm": internal(["browser"]),
  "POST /api/v1/me/mfa/totp/disable": p("帳號", S),
  "POST /api/v1/me/mfa/recovery-codes": p("帳號", S),
  "GET /api/v1/me/reauth": internal(S),
  "POST /api/v1/me/reauth/email/start": internal(S),
  "POST /api/v1/me/reauth/email/verify": internal(S),
  "POST /api/v1/me/reauth/passkey/options": internal(S),
  "POST /api/v1/me/reauth/passkey/verify": internal(S),
  "POST /api/v1/me/reauth/mfa/verify": internal(S),
  "GET /api/v1/me/directory-settings": p("帳號", S),
  "PUT /api/v1/me/directory-settings": p("帳號", S),
  "PUT /api/v1/me/tab-bar": p("帳號", S),
  "GET /api/v1/me/nas": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password-strength": p("帳號", S, { limits: ["nasStrength"] }),
  "PUT /api/v1/me/nas/password": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/vault/options": internal(S, { limits: ["nasRequest"] }),
  "PUT /api/v1/me/nas/password/vault": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/reveal/options": internal(S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/reveal": p("帳號", S, { limits: ["nasRequest"] }),

  // 應用
  "GET /api/v1/apps": scoped("應用", "apps:read"),
  "POST /api/v1/apps/{id}/favorite": p("應用", S),
  "POST /api/v1/apps/{id}/opened": p("應用", S),
  "GET /api/v1/apps/{id}/icon": p("應用", ["anyone"]),
  "GET /api/v1/admin/apps/{id}/owner-candidates": scoped("應用", "apps:read"),
  "PUT /api/v1/admin/apps/{id}/position": scoped("應用", "apps:write"),
  "POST /api/v1/admin/app-routes/{id}/heartbeat": scoped("應用", "apps:write"),
  "POST /api/v1/admin/app-routes/publish": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps": scoped("應用", "apps:write"),
  "GET /api/v1/admin/app-categories": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/enable": scoped("應用", "apps:write"),
  "PATCH /api/v1/admin/apps/{id}": scoped("應用", "apps:write", { limits: ["adminNotice"] }),
  "POST /api/v1/admin/apps/{id}/disable": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps/{id}/deletion": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/delete": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps/{id}/links": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/links": scoped("應用", "apps:write"),
  "PATCH /api/v1/admin/apps/{id}/links/{linkId}": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/delete": scoped("應用", "apps:write"),
  "PUT /api/v1/admin/apps/{id}/links/order": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/icon": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "POST /api/v1/admin/apps/{id}/icon/remove": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon/remove": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/icon/preset": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "GET /api/v1/apps/{id}/links/{linkId}/icon": p("應用", ["anyone"]),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon/preset": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  // Single sign-on holds client secrets: the browser only.
  "GET /api/v1/admin/apps/{id}/sso": p("應用", S),
  "PUT /api/v1/admin/apps/{id}/sso": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/secret": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/rotate": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/revoke": p("應用", S, { limits: ["ssoRequest"] }),

  // 路由與閘道
  "GET /api/v1/admin/app-routes": scoped("路由與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes": scoped("路由與閘道", "apps:write"),
  "PATCH /api/v1/admin/app-routes/{id}": scoped("路由與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/{id}/delete": scoped("路由與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/networks": p("路由與閘道", S),
  "GET /api/v1/admin/app-routes/networks/{id}/deletion": p("路由與閘道", S),
  "POST /api/v1/admin/app-routes/networks/{id}/delete": p("路由與閘道", S),
  "POST /api/v1/admin/app-routes/probe": scoped("路由與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/probe/{id}": scoped("路由與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/{id}/history": scoped("路由與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes/{id}/revert": scoped("路由與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/sync": p("路由與閘道", S),
  "POST /api/v1/admin/app-routes/{id}/access-preview": scoped("路由與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes/{id}/sessions/revoke": scoped("路由與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/{id}/sso": p("路由與閘道", S),
  "POST /api/v1/admin/app-routes/{id}/sso/unlink": p("路由與閘道", S),
  "POST /api/v1/gateway-agent/report": internal(["gateway_agent"]),

  // 權杖: managed in the browser only, never with a token.
  "GET /api/v1/me/api-tokens": p("權杖", S),
  "POST /api/v1/me/api-tokens": p("權杖", S),
  "POST /api/v1/me/api-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotation"] }),
  "POST /api/v1/me/api-tokens/{id}/revoke-previous": p("權杖", S, { limits: ["tokenRotation"] }),
  "POST /api/v1/me/api-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/api-tokens": p("權杖", S),
  "POST /api/v1/admin/api-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/me/access-tokens": p("權杖", S),
  "POST /api/v1/me/access-tokens": p("權杖", S),
  "POST /api/v1/me/access-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotation"] }),
  "POST /api/v1/me/access-tokens/{id}/revoke-previous": p("權杖", S, { limits: ["tokenRotation"] }),
  "POST /api/v1/me/access-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/access-tokens": p("權杖", S),
  "POST /api/v1/admin/access-tokens": p("權杖", S),
  "PATCH /api/v1/admin/access-tokens/{id}": p("權杖", S),
  "POST /api/v1/admin/access-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotation"] }),
  "POST /api/v1/admin/access-tokens/{id}/revoke-previous": p("權杖", S, {
    limits: ["tokenRotation"],
  }),
  "POST /api/v1/admin/access-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/app-routes/{id}/service-tokens": p("權杖", S),
  "POST /api/v1/admin/app-routes/{id}/service-tokens": p("權杖", S),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/rotate": p("權杖", S, {
    limits: ["tokenRotation"],
  }),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke-previous": p("權杖", S, {
    limits: ["tokenRotation"],
  }),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke": p("權杖", S),

  // 應用目錄 API
  "GET /api/v1/apps/me": p("應用目錄 API", ["route_token"]),
  "GET /api/v1/apps/me/users/{sub}": p("應用目錄 API", ["route_token"]),
  "POST /api/v1/apps/me/users/lookup": p("應用目錄 API", ["route_token"]),
  "GET /api/v1/apps/me/users": p("應用目錄 API", ["route_token"]),

  // 通知
  "GET /api/v1/notifications": scoped("通知", "notifications:read"),
  "GET /api/v1/notifications/unread-count": scoped("通知", "notifications:read"),
  "GET /api/v1/notifications/read-count": scoped("通知", "notifications:read"),
  "POST /api/v1/notifications/read": scoped("通知", "notifications:write"),
  "POST /api/v1/notifications/read-all": scoped("通知", "notifications:write"),
  "POST /api/v1/notifications/restore": scoped("通知", "notifications:write", {
    limits: ["notificationArchive"],
  }),
  "POST /api/v1/notifications/archive": scoped("通知", "notifications:write", {
    limits: ["notificationArchive"],
  }),
  "POST /api/v1/notifications/archive-read": scoped("通知", "notifications:write", {
    limits: ["notificationArchive"],
  }),
  "GET /api/v1/me/notification-preferences": p("通知", S),
  "PUT /api/v1/me/notification-preferences": p("通知", S),
  "POST /api/v1/me/push-subscriptions": p("通知", S),
  "PATCH /api/v1/me/push-subscriptions/{id}": p("通知", S),
  "DELETE /api/v1/me/push-subscriptions/{id}": p("通知", S),
  "POST /api/v1/me/push-subscriptions/{id}/test": p("通知", S, { limits: ["notificationTest"] }),
  "POST /api/v1/notifications/act": internal(["action_link"], {
    limits: ["notificationAct", "notificationActAll"],
  }),

  // 公告
  "GET /api/v1/announcements": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/unread-count": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/{id}": scoped("公告", "announcements:read"),
  // Pickers, previews and one's own read state change nothing anyone else sees.
  "POST /api/v1/announcements/{id}/read": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements/read-all": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/options": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements/reach": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements": scoped("公告", "announcements:write", {
    limits: [
      "announcementMemberDay",
      "announcementPerHour",
      "announcementPerDay",
      "announcementSite",
    ],
  }),
  "PATCH /api/v1/announcements/{id}": scoped("公告", "announcements:write"),
  "GET /api/v1/announcements/{id}/deletion": scoped("公告", "announcements:read"),
  "DELETE /api/v1/announcements/{id}": scoped("公告", "announcements:write"),

  // 管理
  "GET /api/v1/admin/roles": p("管理", S),
  "POST /api/v1/admin/roles": p("管理", S),
  "GET /api/v1/admin/roles/{id}": p("管理", S),
  "PATCH /api/v1/admin/roles/{id}": p("管理", S, { limits: ["adminNotice"] }),
  "POST /api/v1/admin/roles/{id}/members": p("管理", S),
  "DELETE /api/v1/admin/roles/{id}/members/{userId}": p("管理", S),
  "GET /api/v1/admin/roles/{id}/deletion": p("管理", S),
  "POST /api/v1/admin/roles/{id}/delete": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/users/{id}/deletion": p("管理", S),
  "POST /api/v1/admin/users/{id}/delete": p("管理", S),
  "GET /api/v1/admin/user-deletion-follow-ups": p("管理", S),
  "POST /api/v1/admin/user-deletion-follow-ups/{id}/resolve": p("管理", S),
  "GET /api/v1/admin/users/{id}/personal-prefix": p("管理", S),
  "GET /api/v1/admin/users/{id}/personal-prefix/preview": p("管理", S),
  "PATCH /api/v1/admin/users/{id}/personal-prefix": p("管理", S),
  "GET /api/v1/admin/personal-prefixes": p("管理", S),
  "POST /api/v1/admin/personal-prefixes/{prefix}/release": p("管理", S),
  "GET /api/v1/admin/users": p("管理", S),
  "POST /api/v1/admin/users": p("管理", S, { limits: ["memberInvite", "adminNotice"] }),
  "GET /api/v1/admin/users/{id}": p("管理", S),
  "PATCH /api/v1/admin/users/{id}": p("管理", S, { limits: ["adminNotice"] }),
  "PATCH /api/v1/admin/users/{id}/username": p("管理", S),
  "PUT /api/v1/admin/users/{id}/email": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/users/{id}/invite-link": p("管理", S),
  "POST /api/v1/admin/users/{id}/invite-link": p("管理", S, { limits: ["memberInvite"] }),
  "DELETE /api/v1/admin/users/{id}/invite-link": p("管理", S),
  "GET /api/v1/admin/users/{id}/security": p("管理", S),
  "POST /api/v1/admin/users/{id}/mfa/reset": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/audit": p("管理", S),
  "GET /api/v1/admin/sign-in-protection": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/blocks/{id}/clear": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/networks": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/networks/{id}/delete": p("管理", S),
  "GET /api/v1/admin/status": p("管理", S),
  "GET /api/v1/admin/sync-jobs": p("管理", S),
  "GET /api/v1/admin/sync": p("管理", S),
  "GET /api/v1/admin/sync/github/people": p("管理", S),
  "POST /api/v1/admin/sync/{provider}/refresh": p("管理", S),
  "GET /api/v1/admin/nas": p("管理", S),
  "GET /api/v1/admin/nas/connection": p("管理", S),
  "POST /api/v1/admin/nas/connection/probe-certificate": p("管理", S, {
    limits: ["nasConnectionProbe"],
  }),
  "PUT /api/v1/admin/nas/connection": p("管理", S, { limits: ["nasConnectionChange"] }),
  "POST /api/v1/admin/nas/connection/test": p("管理", S, { limits: ["nasConnectionTest"] }),
  "DELETE /api/v1/admin/nas/connection": p("管理", S, { limits: ["nasConnectionChange"] }),
  "PUT /api/v1/admin/nas/connection/sync": p("管理", S, { limits: ["nasConnectionChange"] }),
};

// ── Lookup ───────────────────────────────────────────────────────────────────────────────

type Compiled = {
  method: string;
  pattern: RegExp;
  params: string[];
  key: string;
  policy: Policy;
};

const compiled: Compiled[] = Object.entries(POLICIES)
  .map(([key, policy]) => {
    const [method = "", path = ""] = key.split(" ");
    const params: string[] = [];
    const source = path
      .split(/(\{[^}]+\})/)
      .map((part) => {
        const name = /^\{([^}]+)\}$/.exec(part)?.[1];
        if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        params.push(name);
        return "([^/]+)";
      })
      .join("");
    return { method, pattern: new RegExp(`^${source}$`), params, key, policy };
  })
  // Literal paths before parameterised ones: /admin/app-routes/sync before /{id}.
  .sort((a, b) => a.params.length - b.params.length);

export type Matched = { key: string; policy: Policy; params: Record<string, string> };

/** The policy for a request, with its path parameters; HEAD uses GET's. */
export function policyFor(method: string, path: string): Matched | null {
  const verb = method === "HEAD" ? "GET" : method;
  for (const entry of compiled) {
    if (entry.method !== verb) continue;
    const match = entry.pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    entry.params.forEach((name, index) => {
      const raw = match[index + 1] ?? "";
      try {
        params[name] = decodeURIComponent(raw);
      } catch {
        params[name] = raw;
      }
    });
    return { key: entry.key, policy: entry.policy, params };
  }
  return null;
}

/** "每分鐘 60 次（每人）" for the docs. */
export function describeLimit(rule: Limit): string {
  const window =
    rule.windowMs === MINUTE
      ? "每分鐘"
      : rule.windowMs === HOUR
        ? "每小時"
        : rule.windowMs === DAY
          ? "每天"
          : rule.windowMs % MINUTE === 0
            ? `每 ${rule.windowMs / MINUTE} 分鐘`
            : `每 ${rule.windowMs / 1000} 秒`;
  const by: Record<LimitKey, string> = {
    route: "每個服務",
    user: "每人",
    ip: "每個來源 IP",
    site: "全站",
    account: "每個帳號",
  };
  return `${window} ${rule.limit} 次（${by[rule.key]}）`;
}
