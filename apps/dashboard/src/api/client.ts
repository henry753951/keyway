import { trackRequest } from "@/lib/slow-requests";
import { ICON_SWATCHES } from "@/lib/icon-colors";
import { UserFacingError } from "@/lib/errors";
import { expireSession, isSessionEnded, queryClient } from "@/lib/query-client";
import {
  parseAppConsents,
  parseDirectoryApps,
  parseAdminApps,
  parseAudit,
  parseIdentities,
  parseFullMe,
  parseMe,
  parseTabBar,
  parseMfaStatus,
  parseRecoveryCodes,
  parseTotpSetup,
  parseUserSecurity,
  parseOAuthProviders,
  parseSignInDestination,
  parseOAuthRedirect,
  parsePasskey,
  parsePasskeys,
  parseReauthResult,
  parseReauthStatus,
  parseSessions,
  parseSyncJobs,
  parseSyncOverview,
  parseUsers,
  parseUserPage,
  parseAs,
  schemas,
  webUrl,
  type AdminUser,
  type UserPage,
  type AdminApp,
  type AuditEvent,
  type DirectoryApp,
  type Application,
  type LinkedIdentity,
  type Me,
  type MfaStatus,
  type TotpSetup,
  type UserSecurity,
  type OAuthProvider,
  type Passkey,
  type ProviderKey,
  type ReauthResult,
  type ReauthStatus,
  type AccountSession,
  type SyncJob,
  type SyncOverview,
  type SignInDestination,
  type TabBar,
  type TabBarUpdate,
} from "./contract";
import type { components, paths } from "./schema.gen";

export type CreateApplicationInput = NonNullable<
  paths["/api/v1/admin/apps"]["post"]["requestBody"]
>["content"]["application/json"];
type GeneratedUserUpdate = NonNullable<
  paths["/api/v1/admin/users/{id}"]["patch"]["requestBody"]
>["content"]["application/json"];
export type UpdateUserInput = GeneratedUserUpdate &
  (
    | { roles: NonNullable<GeneratedUserUpdate["roles"]>; expectedRoles: string[] }
    | { roles?: never; expectedRoles?: never }
  );
type EnableApplicationId =
  paths["/api/v1/admin/apps/{id}/enable"]["post"]["parameters"]["path"]["id"];
type UpdateUserId = paths["/api/v1/admin/users/{id}"]["patch"]["parameters"]["path"]["id"];
type AuditCursor = NonNullable<
  paths["/api/v1/admin/audit"]["get"]["parameters"]["query"]
>["before"];

export class ApiError extends UserFacingError {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    /** The refusal's JSON body, for answers that say more than a code (e.g. who conflicted). */
    public readonly body?: unknown,
  ) {
    super(message);
  }
}

export async function request(
  path: string,
  { invalidate = true, ...options }: RequestInit & { invalidate?: boolean } = {},
): Promise<unknown> {
  let response: Response;
  const done = trackRequest("api", "/api/v1" + path, options.method);
  try {
    response = await fetch(`/api/v1${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
      headers: { Accept: "application/json", ...options.headers },
    });
  } catch {
    done(null);
    throw new ApiError(0, "無法連線至服務，請稍後重試。");
  }

  try {
    return await readResponse(response, invalidate, options);
  } finally {
    done(response.status);
  }
}

async function readResponse(
  response: Response,
  invalidate: boolean,
  options: RequestInit,
): Promise<unknown> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const code =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : undefined;
    if (response.status === 401) {
      const error = new ApiError(
        401,
        code === "invalid_code"
          ? "代碼不正確或已使用過，請再試一次。"
          : code === "mfa_expired"
            ? "這次登入已逾時，請重新登入。"
            : code === "invalid_credential"
              ? "這把 Passkey 無法登入，請改用其他方式。"
              : "登入已結束，請重新登入。",
        code,
      );
      // Direct actions end the session the same way queries do; sign-in form errors do not.
      if (isSessionEnded(error)) expireSession();
      throw error;
    }
    if (response.status === 403) {
      throw new ApiError(
        403,
        code === "invalid_origin"
          ? "目前開啟的網址與服務設定不符，請從正式網址重新開啟此頁。"
          : code === "strong_factor_required"
            ? "請用 Passkey 或驗證器代碼確認身分。"
            : code === "recent_login_required"
              ? "此操作需要重新驗證身分。你仍保持登入。"
              : code === "last_sign_in_method"
                ? "請先新增另一種登入方式，才能移除最後一種。"
                : code === "step_up_required"
                  ? "這項操作需要重新驗證。"
                  : "目前帳號沒有執行此操作的權限。",
        code,
      );
    }
    const knownErrors: Record<string, string> = {
      nas_not_configured: "NAS 帳號服務尚未啟用。",
      nas_unavailable: "暫時無法連線至 NAS，請稍後再試。",
      nas_timeout: "NAS 回應逾時。請重新載入帳號狀態後再試。",
      nas_password_too_weak: "密碼強度不足或包含個人資訊，請改用更長的隨機密碼。",
      nas_password_result_unknown:
        "NAS 密碼可能已更新，但未收到確認。請保留新密碼，先用它確認登入；也可重新設定密碼。",
      nas_version_conflict: "NAS 帳號設定已更新，請重新載入後再操作。",
      nas_account_not_owned: "此 NAS 帳號的身分紀錄不符，為保護既有帳號已停止修改。",
      nas_account_disabled: "NAS 帳號尚未啟用，請聯絡管理員。",
      nas_api_402: "NAS 拒絕服務帳號登入，請管理員檢查連線權限。",
      nas_api_105: "NAS 服務帳號沒有執行此操作的權限。",
      sso_version_conflict: "SSO 設定已被更新，請重新載入後再操作。",
      sso_storage_not_configured: "伺服器尚未設定 SSO 憑證加密金鑰。",
      oidc_not_configured: "伺服器尚未啟用 OIDC 身份服務。",
      saml_not_configured: "伺服器尚未啟用 SAML 身份服務。",
      signing_algorithm_unavailable: "身份服務未配置此簽章演算法，請選擇其他演算法。",
      invalid_sp_metadata: "SP metadata XML 無效，請從目的應用重新匯出。",
      signed_sp_with_one_https_acs_required:
        "SP 必須簽署登入要求，並提供單一安全的 HTTP-POST ACS。",
      sp_signing_certificate_required: "SP metadata 必須包含簽章憑證。",
      sp_rsa_certificate_required: "SP 簽章憑證須使用至少 2048 位元的 RSA 金鑰。",
      sp_encryption_certificate_required: "請提供 SP 加密憑證，或關閉 assertion 加密。",
      certificate_generation_unavailable: "暫時無法產生簽章憑證，請稍後再試。",
      sso_not_configured: "請先儲存此應用的 SSO 接入設定。",
      sso_credentials_revoked: "憑證已撤銷；請重新產生並配置目的應用後再啟用。",
      secret_unavailable: "此應用目前沒有可查看的 OIDC secret。",
      protocol_type_mismatch: "SSO 設定與應用的接入類型不符。",
      invalid_application_url: "網址需使用 HTTPS（本機可用 HTTP），且不可含帳密、查詢參數或片段。",
      invalid_link_url: "請填 http(s) 網址或 IP:連接埠；HTTP 只限區網位址，不可含帳密。",
      too_many_links: "每個應用最多 10 個連結。",
      link_order_mismatch: "連結已被其他人更新，請重新載入後再排序。",
      unknown_role: "有角色不存在，請重新載入後再選。",
      oidc_client_required_or_unexpected: "OIDC 應用必須填寫 client ID；其他類型不可使用。",
      oidc_client_not_configured: "伺服器尚未配置對應的 OIDC client，無法啟用。",
      saml_sp_not_configured: "伺服器尚未配置對應的 SAML SP 與 issuer，無法啟用。",
      gateway_not_configured: "伺服器尚未配置 ForwardAuth gateway，無法啟用。",
      protocol_not_configured: "伺服器尚未配置此接入類型，無法啟用。",
      application_exists: "應用 slug 或 OIDC client ID 已存在。",
      invalid_icon: "圖片無法讀取，請選擇完整的 PNG、JPEG 或 WebP。",
      unsupported_icon: "只接受靜態 PNG、JPEG 或 WebP；不接受 SVG 或動畫。",
      icon_too_large: "圖片不可超過 2 MiB 或 1600 萬像素。",
      icon_storage_unavailable: "圖示儲存暫時無法連線，請稍後再試。",
      icon_version_conflict: "圖示已被其他操作更新，請重新載入後再操作。",
      identity_exists: "帳號或電子郵件已存在。",
      last_admin: "還需要另一位可登入的管理員，才能停用、移除管理權或重設驗證器。",
      not_activated: "對方還沒接受邀請，帳號無法直接啟用。",
      already_activated: "帳號已啟用過，不能改回待啟用。",
      unchanged: "Email 沒有變更。",
      not_found: "資料不存在或已移除，請重新載入列表。",
      reserved_hostname: "這個主機名稱已保留給登入或管理用途。",
      hostname_exists: "這個網址已被其他路由使用。",
      provider_not_configured: "伺服器尚未設定這個登入方式。",
      already_linked: "這個帳號已經連結過同一個服務。",
      rate_limited: "請求太頻繁，請稍後再試。",
      refresh_cooldown: "剛更新過，一分鐘後可再更新。",
      provider_rate_limited: "來源服務暫時限制請求，將在冷卻後自動重試。",
      invalid_code: "代碼不正確或已使用過，請再試一次。",
      mfa_expired: "這次登入已逾時，請重新登入。",
      too_many_attempts: "嘗試次數過多，請重新登入。",
      mfa_not_configured: "伺服器尚未設定驗證器功能。",
      already_enabled: "驗證器已經啟用。",
      setup_not_started: "設定已逾時，請重新開始。",
      mfa_not_enabled: "尚未啟用驗證器。",
      invalid_mfa_code: "驗證器代碼或復原碼不正確，請再試一次。",
      invalid_credential: "這把 Passkey 無法驗證這個帳號，請改用其他方式。",
      delivery_failed: "驗證碼暫時無法寄出，請稍後再試或改用 Passkey。",
      inventory_not_configured: "尚未設定同步來源的唯讀憑證。",
      inventory_account_mismatch: "同步來源與既有資料不符，請先確認伺服器的組織或帳號設定。",
      push_not_configured: "伺服器尚未設定推播。",
      push_unavailable: "推播服務暫時沒有回應，請稍後再試。",
      invalid_subscription: "這個瀏覽器的推播訂閱無法使用，請重新開啟推播。",
      subscription_taken: "這個瀏覽器的推播已綁定其他帳號，請先在該帳號移除。",
      too_many_devices: "最多 10 個裝置可接收推播，請先移除不用的裝置。",
      required_channel: "安全通知的 Email 不能關閉。",
      invalid_quiet_hours: "勿擾時段的開始與結束時間需不同，並以 15 分鐘為單位。",
      gone: "這個連結已失效、已使用過，或已被較新的變更取代。",
    };
    throw new ApiError(
      response.status,
      (code && knownErrors[code]) ||
        (response.status === 400
          ? "伺服器拒絕這筆資料，請檢查欄位與設定。"
          : `入口服務暫時無法完成請求（${response.status}）。`),
      code,
      body,
    );
  }

  if (invalidate && (options.method ?? "GET").toUpperCase() !== "GET") {
    // Pages not on screen drop their copy, so opening one again (Back included) loads what the
    // server holds now instead of showing pre-save data first; visible ones refetch in place.
    queryClient.removeQueries({ type: "inactive" });
    void queryClient.invalidateQueries({ type: "active" });
  }
  if (response.status === 204) return undefined;
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new ApiError(response.status, "API 未回傳 JSON。請確認 /api/v1 代理設定。");
  }
  return response.json() as Promise<unknown>;
}

/** A same-origin JSON write (the header marks it as the dashboard's own request). */
export const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
  body: JSON.stringify(body),
});

function post(path: string, body?: object, extra: Record<string, string> = {}): Promise<unknown> {
  return request(path, {
    method: "POST",
    headers: body
      ? { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", ...extra }
      : { "X-Requested-With": "XMLHttpRequest", ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const parseOk = (value: unknown): void => void parseAs(schemas.Ok)(value);

const parsePasskeyOptions = (value: unknown): { challengeId: string; options: unknown } =>
  parseAs(schemas.PasskeyOptions)(value);

export async function getMe(signal?: AbortSignal): Promise<Me> {
  return parseFullMe(await request("/me", { signal }));
}

/** Stores the phone tab bar for one context: four tabs, or none for the default order. */
export async function saveTabBar(update: TabBarUpdate): Promise<TabBar> {
  return parseTabBar(
    await request("/me/tab-bar", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify(update),
    }),
  );
}

export async function changeUsername(
  input: { username: string; expectedUsername: string },
  userId?: string,
): Promise<void> {
  parseOk(
    await request(
      userId ? `/admin/users/${encodeURIComponent(userId)}/username` : "/me/username",
      jsonBody(userId ? "PATCH" : "POST", input),
    ),
  );
}

export async function getPasskeys(signal?: AbortSignal): Promise<Passkey[]> {
  return parsePasskeys(await request("/me/passkeys", { signal }));
}

/** Names (or, with null, un-names) one of the signed-in person's own Passkeys. */
export async function renamePasskey(id: string, nickname: string | null): Promise<Passkey> {
  return parsePasskey(
    await request(`/me/passkeys/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ nickname }),
    }),
  );
}

export async function getReauthStatus(signal?: AbortSignal): Promise<ReauthStatus> {
  return parseReauthStatus(await request("/me/reauth", { signal }));
}

export async function getReauthPasskeyOptions(): Promise<{
  challengeId: string;
  options: unknown;
}> {
  return parsePasskeyOptions(await post("/me/reauth/passkey/options"));
}

export async function verifyReauthPasskey(
  challengeId: string,
  credential: PublicKeyCredentialJSON,
): Promise<ReauthResult> {
  return parseReauthResult(await post("/me/reauth/passkey/verify", { challengeId, credential }));
}

/** Mails a code to the account's own address (only when the server sends mail). */
export async function startReauthEmail(): Promise<void> {
  parseOk(await post("/me/reauth/email/start"));
}

export async function verifyReauthEmail(code: string): Promise<ReauthResult> {
  return parseReauthResult(await post("/me/reauth/email/verify", { code }));
}

/** The authenticator's current code or one unused recovery code, on its own. */
export async function verifyReauthMfa(
  input: { totpCode: string } | { recoveryCode: string },
): Promise<ReauthResult> {
  return parseReauthResult(await post("/me/reauth/mfa/verify", input));
}

export async function revokePasskey(
  id: paths["/api/v1/me/passkeys/{id}/revoke"]["post"]["parameters"]["path"]["id"],
): Promise<void> {
  parseOk(await post(`/me/passkeys/${encodeURIComponent(id)}/revoke`));
}

/** Continuation URLs this long are not looked up (the request line would be too large). */
const DESTINATION_LOOKUP_LIMIT = 12_000;

/** Names the app a validated `returnTo` continues to; null without asking for a long one. */
export async function getSignInDestination(
  returnTo: string,
  signal?: AbortSignal,
): Promise<SignInDestination | null> {
  if (returnTo.length > DESTINATION_LOOKUP_LIMIT) return null;
  return parseSignInDestination(
    await request(`/auth/destination?${new URLSearchParams({ returnTo })}`, { signal }),
  );
}

/** Where the destination's icon is served; it is checked against `returnTo` again. */
export const signInDestinationIcon = (returnTo: string) =>
  `/api/v1/auth/destination/icon?${new URLSearchParams({ returnTo })}`;

export async function getOAuthProviders(signal?: AbortSignal): Promise<OAuthProvider[]> {
  return parseOAuthProviders(await request("/auth/oauth/providers", { signal }));
}

/**
 * Starts a GitHub / Discord round trip and returns the provider URL to open.
 * `login` signs in with a linked account; `link` attaches one to the signed-in account;
 * `reauth` re-verifies the signed-in session with its linked account (`returnTo`: the
 * dashboard path to come back to, when the round trip leaves this window).
 */
export async function startOAuth(
  provider: ProviderKey,
  purpose: "login" | "link" | "reauth",
  returnTo?: string,
  /** The popup attempt's nonce, when the round trip runs in a separate window. */
  popup?: string,
): Promise<string> {
  return parseOAuthRedirect(
    await post(`/auth/oauth/${provider}/start`, {
      purpose,
      ...(returnTo ? { returnTo } : {}),
      ...(popup ? { popup } : {}),
    }),
  );
}

export async function getIdentities(signal?: AbortSignal): Promise<LinkedIdentity[]> {
  return parseIdentities(await request("/me/identities", { signal }));
}

export async function unlinkIdentity(provider: ProviderKey): Promise<void> {
  parseOk(await post(`/me/identities/${provider}/unlink`));
}

export async function getSessions(signal?: AbortSignal): Promise<AccountSession[]> {
  return parseSessions(await request("/me/sessions", { signal }));
}

export async function revokeSession(
  id: paths["/api/v1/me/sessions/{id}/revoke"]["post"]["parameters"]["path"]["id"],
): Promise<void> {
  parseOk(await post(`/me/sessions/${encodeURIComponent(id)}/revoke`));
}

export async function revokeAllSessions(): Promise<void> {
  parseOk(await post("/me/sessions/revoke-all"));
}

/** Whether the server can mail sign-in codes (mail is configured). */
export async function getEmailSignIn(signal?: AbortSignal): Promise<boolean> {
  return (await getEmailSignInOptions(signal)).enabled;
}

/**
 * Email codes, and the human-check site key the email step needs (null: none, also when
 * the check is off, on a trusted network, or in a browser that signed in before).
 */
export async function getEmailSignInOptions(
  signal?: AbortSignal,
): Promise<{ enabled: boolean; siteKey: string | null }> {
  return parseAs(schemas.EmailSignIn)(await request("/auth/email", { signal }));
}

/** Sends a code if the account exists; `headers` carry the human-check token when needed. */
export async function startEmailLogin(
  identity: string,
  headers: Record<string, string> = {},
): Promise<void> {
  parseOk(await post("/auth/email/start", { identity }, headers));
}

/** Seconds to wait from a 429 answer, when it says. */
export function retryAfterOf(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  const body = error.body as { retryAfter?: unknown } | undefined;
  return typeof body?.retryAfter === "number" ? body.retryAfter : null;
}

/** The account, or "mfa" when the authenticator or a recovery code is needed next. */
export async function verifyEmailLogin(identity: string, code: string): Promise<Me | "mfa"> {
  const body = await post("/auth/email/verify", { identity, code });
  return typeof body === "object" && body !== null && "mfa" in body ? "mfa" : parseMe(body);
}

/** The second sign-in step: a 6-digit authenticator code or a recovery code. */
export async function verifyMfa(input: { code: string } | { recoveryCode: string }): Promise<Me> {
  return parseMe(await post("/auth/mfa/verify", input));
}

export async function getMfaStatus(signal?: AbortSignal): Promise<MfaStatus> {
  return parseMfaStatus(await request("/me/mfa", { signal }));
}

export async function startTotpSetup(): Promise<TotpSetup> {
  return parseTotpSetup(await post("/me/mfa/totp/setup"));
}

/** Confirms the authenticator with its first code; returns the recovery codes, shown once. */
export async function confirmTotp(code: string): Promise<string[]> {
  return parseRecoveryCodes(await post("/me/mfa/totp/confirm", { code }));
}

export async function disableTotp(): Promise<void> {
  parseOk(await post("/me/mfa/totp/disable"));
}

export async function regenerateRecoveryCodes(): Promise<string[]> {
  return parseRecoveryCodes(await post("/me/mfa/recovery-codes"));
}

export async function logout(): Promise<void> {
  parseOk(await post("/auth/logout"));
}

export async function getPasskeyLoginOptions(): Promise<{ challengeId: string; options: unknown }> {
  return parsePasskeyOptions(await post("/auth/passkey/options"));
}

export async function verifyPasskeyLogin(
  challengeId: string,
  credential: PublicKeyCredentialJSON,
): Promise<Me> {
  return parseMe(await post("/auth/passkey/verify", { challengeId, credential }));
}

export async function getPasskeyRegistrationOptions(): Promise<{
  challengeId: string;
  options: unknown;
}> {
  return parsePasskeyOptions(await post("/me/passkeys/options"));
}

export async function verifyPasskeyRegistration(
  challengeId: string,
  credential: PublicKeyCredentialJSON,
): Promise<Passkey> {
  return parsePasskey(await post("/me/passkeys/verify", { challengeId, credential }));
}

export async function getApps(signal?: AbortSignal): Promise<DirectoryApp[]> {
  return parseDirectoryApps(await request("/apps", { signal }));
}

const parseDirectorySettings = parseAs(schemas.DirectorySettings);

/** Whether 我的應用 shows 最近使用; kept on the account so it follows the person. */
export async function getDirectorySettings(signal?: AbortSignal) {
  return parseDirectorySettings(await request("/me/directory-settings", { signal }));
}

export async function setShowRecentApps(showRecent: boolean) {
  return parseDirectorySettings(
    await request("/me/directory-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ showRecent }),
    }),
  );
}

export async function setAppFavorite(id: string, favorite: boolean): Promise<void> {
  parseOk(await post(`/apps/${encodeURIComponent(id)}/favorite`, { favorite }));
}

export async function recordAppOpen(id: string): Promise<void> {
  parseOk(await post(`/apps/${encodeURIComponent(id)}/opened`));
}

/** Filters of 成員 besides the search; values the API leaves out (all, newest) are omitted. */
export type UserFilters = {
  status?: "PENDING" | "ACTIVE" | "DISABLED";
  role?: string;
  passkey?: "yes" | "no";
  sort?: "oldest" | "name";
};

export async function getUsers(
  query = "",
  before?: string,
  signal?: AbortSignal,
  filters: UserFilters = {},
): Promise<UserPage> {
  const search = new URLSearchParams();
  if (query) search.set("query", query);
  if (before) search.set("before", before);
  for (const [key, value] of Object.entries(filters)) if (value) search.set(key, value);
  return parseUserPage(await request(`/admin/users?${search}`, { signal }));
}

export async function getUser(id: string, signal?: AbortSignal): Promise<AdminUser> {
  return parseUsers([await request(`/admin/users/${encodeURIComponent(id)}`, { signal })])[0]!;
}

export async function getAdminApps(signal?: AbortSignal): Promise<AdminApp[]> {
  return parseAdminApps(await request("/admin/apps", { signal }));
}

/** The one category list shared by bookmarks, SSO apps and routes. */
export async function getAppCategories(signal?: AbortSignal): Promise<string[]> {
  return parseAs(schemas.ApplicationCategories)(await request("/admin/app-categories", { signal }))
    .categories;
}

export async function createApplication(input: CreateApplicationInput): Promise<Application> {
  const app = parseAs(schemas.Application)(await post("/admin/apps", input));
  return { ...app, url: webUrl(app.url) };
}

export async function enableApplication(id: EnableApplicationId): Promise<void> {
  parseOk(await post(`/admin/apps/${encodeURIComponent(id)}/enable`));
}

export async function disableApplication(id: EnableApplicationId): Promise<void> {
  parseOk(await post(`/admin/apps/${encodeURIComponent(id)}/disable`));
}

export const uploadApplicationIcon = (id: EnableApplicationId, file: File, iconId: string | null) =>
  uploadIcon({ appId: id }, file, iconId);

export const removeApplicationIcon = (id: EnableApplicationId, iconId: string) =>
  removeIcon({ appId: id }, iconId);

/**
 * A 圖示庫 choice: a Lucide export name, the tile's #RRGGBB background (null: none, links
 * only) and, without a background, the glyph's colour (null: the chip's text colour).
 */
export type IconPresetInput = components["schemas"]["LinkIconPreset"];
const linkIconPath = (id: EnableApplicationId, linkId: string) =>
  `/admin/apps/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}/icon`;
const appIconPath = (id: EnableApplicationId) => `/admin/apps/${encodeURIComponent(id)}/icon`;

/** Where an icon is written: the app's own, or one of its links'. */
export type IconTarget = { appId: EnableApplicationId; linkId?: string };
const iconPath = ({ appId, linkId }: IconTarget) =>
  linkId ? linkIconPath(appId, linkId) : appIconPath(appId);

/** Sets an app's or a link's icon from 圖示庫; `iconId` is the current one (compare-and-swap). */
export async function applyIconPreset(
  target: IconTarget,
  preset: IconPresetInput,
  iconId: string | null,
): Promise<void> {
  parseOk(
    await request(`${iconPath(target)}/preset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        "If-Match": iconId ?? "none",
      },
      // An app icon always has a background, and its body has no glyph colour.
      body: JSON.stringify(
        target.linkId
          ? { icon: preset.icon, color: preset.color, glyphColor: preset.glyphColor ?? null }
          : ({
              icon: preset.icon,
              color: preset.color ?? ICON_SWATCHES[5],
            } satisfies components["schemas"]["ApplicationIconPreset"]),
      ),
    }),
  );
}

export async function uploadIcon(
  target: IconTarget,
  file: File,
  iconId: string | null,
): Promise<void> {
  parseOk(
    await request(iconPath(target), {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "If-Match": iconId ?? "none" },
      body: file,
    }),
  );
}

export async function removeIcon(target: IconTarget, iconId: string): Promise<void> {
  parseOk(
    await request(`${iconPath(target)}/remove`, {
      method: "POST",
      headers: { "If-Match": iconId },
    }),
  );
}

export type ApplicationLinkInput = components["schemas"]["ApplicationLinkInput"];
const linksPath = (id: EnableApplicationId) => `/admin/apps/${encodeURIComponent(id)}/links`;

export async function createApplicationLink(
  id: EnableApplicationId,
  input: ApplicationLinkInput,
): Promise<void> {
  await post(linksPath(id), input);
}

export async function updateApplicationLink(
  id: EnableApplicationId,
  linkId: string,
  input: Partial<ApplicationLinkInput>,
): Promise<void> {
  await request(`${linksPath(id)}/${encodeURIComponent(linkId)}`, jsonBody("PATCH", input));
}

export async function deleteApplicationLink(id: EnableApplicationId, linkId: string) {
  parseOk(await post(`${linksPath(id)}/${encodeURIComponent(linkId)}/delete`));
}

export async function reorderApplicationLinks(id: EnableApplicationId, ids: string[]) {
  await request(`${linksPath(id)}/order`, jsonBody("PUT", { ids }));
}

/** Refusals of a new owner (`PATCH /admin/apps/{id}` with `owner`), in one line each. */
export const appOwnerErrors: Record<string, string> = {
  owner_not_member: "只能交給已啟用的成員。",
  infra_owner_admin_only: "管理服務只能交給管理員。",
  unknown_owner: "找不到這個人或角色，請重新選擇。",
  role_not_held: "只能交給你所在的角色。",
  owner_change_admin_only: "只有管理員可以改成由管理員代管。",
};

export type AppOwnerCandidates = components["schemas"]["AppOwnerCandidates"];
export type AppOwnerCandidate = AppOwnerCandidates["people"][number];
export type AppOwnerRoleCandidate = AppOwnerCandidates["roles"][number];

/**
 * Who the app may be handed to (asked by its owner or an admin), matched by name; ≤ 20 each:
 * people, and team roles (every one for an admin, the ones held for others).
 */
export async function getAppOwnerCandidates(
  id: EnableApplicationId,
  query: string,
  signal?: AbortSignal,
): Promise<AppOwnerCandidates> {
  const term = query.trim();
  const search = term ? `?${new URLSearchParams({ query: term })}` : "";
  return parseAs(schemas.AppOwnerCandidates)(
    await request(`/admin/apps/${encodeURIComponent(id)}/owner-candidates${search}`, { signal }),
  );
}

export async function setAppPosition(id: string, after: string | null) {
  parseOk(
    await request(`/admin/apps/${encodeURIComponent(id)}/position`, jsonBody("PUT", { after })),
  );
}

export async function updateApplication(
  id: EnableApplicationId,
  input: components["schemas"]["UpdateApplication"],
): Promise<AdminApp> {
  return parseAdminApps([
    await request(`/admin/apps/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify(input),
    }),
  ])[0]!;
}

export async function getUserSecurity(
  id: UpdateUserId,
  signal?: AbortSignal,
): Promise<UserSecurity> {
  return parseUserSecurity(
    await request(`/admin/users/${encodeURIComponent(id)}/security`, { signal }),
  );
}

/** Removes someone's authenticator and recovery codes and signs them out everywhere. */
export async function resetUserMfa(id: UpdateUserId, reason: string): Promise<void> {
  parseOk(await post(`/admin/users/${encodeURIComponent(id)}/mfa/reset`, { reason }));
}

export type InviteLink = components["schemas"]["InviteLink"];
/** ACTIVATE: a pending account's first sign-in method; RECOVERY: 補登入方式 for an active one. */
export type InvitePurpose = InviteLink["purpose"];
export type OpenInvite = NonNullable<components["schemas"]["OpenInvite"]["open"]>;

const parseInviteLink = parseAs(schemas.InviteLink);

/** Creates a pending account and its first invitation link. */
export async function createUser(
  input: components["schemas"]["CreateUser"],
): Promise<AdminUser & { inviteLink: InviteLink }> {
  const { inviteLink, ...user } = parseAs(schemas.CreatedUser)(await post("/admin/users", input));
  // A new account's link always activates it.
  return { ...user, inviteLink: { ...inviteLink, purpose: "ACTIVATE" } };
}

/** The account's link that is still open, if any (never the link itself). */
export async function getOpenInvite(
  id: UpdateUserId,
  signal?: AbortSignal,
): Promise<OpenInvite | null> {
  const { open } = parseAs(schemas.OpenInvite)(
    await request(`/admin/users/${encodeURIComponent(id)}/invite-link`, { signal }),
  );
  return open ?? null;
}

/**
 * A new one-time link; any earlier one stops working. For an active account it is a recovery
 * link (補登入方式) and needs a recent verification (403 recent_login_required).
 */
export async function createInviteLink(id: UpdateUserId, sendEmail = false): Promise<InviteLink> {
  return parseInviteLink(
    await post(`/admin/users/${encodeURIComponent(id)}/invite-link`, { sendEmail }),
  );
}

/** Stops the account's open link. */
export async function revokeInviteLink(id: UpdateUserId): Promise<void> {
  parseOk(
    await request(`/admin/users/${encodeURIComponent(id)}/invite-link`, {
      method: "DELETE",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }),
  );
}

export async function updateUser(id: UpdateUserId, input: UpdateUserInput): Promise<AdminUser> {
  return parseUsers([
    await request(`/admin/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify(input),
    }),
  ])[0];
}

/** Audit filters (see the API): `action` is a key or a dotted prefix, `actor` may be `system`. */
export type AuditFilters = {
  actor?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  subject?: string;
  from?: string;
  to?: string;
};

export async function getAudit(
  before: AuditCursor,
  signal?: AbortSignal,
  filters: AuditFilters = {},
): Promise<AuditEvent[]> {
  const search = new URLSearchParams();
  if (before) search.set("before", before);
  for (const [key, value] of Object.entries(filters)) if (value) search.set(key, value);
  const query = search.toString();
  return parseAudit(await request(query ? `/admin/audit?${query}` : "/admin/audit", { signal }));
}

export async function getSyncJobs(signal?: AbortSignal): Promise<SyncJob[]> {
  return parseSyncJobs(await request("/admin/sync-jobs", { signal }));
}

export async function getSyncOverview(signal?: AbortSignal): Promise<SyncOverview> {
  return parseSyncOverview(await request("/admin/sync", { signal }));
}

export async function refreshInventory(provider: SyncJob["provider"]): Promise<void> {
  parseAs(schemas.SyncStarted)(await post(`/admin/sync/${provider}/refresh`));
}
export async function getAppConsents(signal?: AbortSignal) {
  return parseAppConsents(await request("/me/app-consents", { signal }));
}

export async function revokeAppConsent(applicationId: string): Promise<void> {
  parseOk(await post(`/me/app-consents/${encodeURIComponent(applicationId)}/revoke`));
}
