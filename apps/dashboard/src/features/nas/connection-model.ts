import type { NasConnection } from "./connection-client";

/** The connect flow's steps, in order: 位址 → 憑證 → 帳號 → 完成. */
export const connectSteps = ["位址", "憑證", "帳號", "完成"] as const;
export type ConnectStep = "address" | "trust" | "account" | "done";

export type DsmAddress = { ok: true; origin: string } | { ok: false; message: string };

const addressHelp = "請輸入 DSM 的位址，例如 nas.local:5001。";

/**
 * What the admin typed, as the https origin Keyway stores: `nas.local:5001` and
 * `https://nas.local:5001/` both become `https://nas.local:5001`. No path, query or credentials.
 */
export function normalizeDsmAddress(input: string): DsmAddress {
  const value = input.trim();
  if (!value) return { ok: false, message: addressHelp };
  if (/^http:\/\//i.test(value)) return { ok: false, message: "DSM 只接受 https 位址。" };
  const withScheme = /^https:\/\//i.test(value) ? value : `https://${value}`;
  const hostPart = withScheme.slice("https://".length).replace(/\/$/, "");
  if (!hostPart || /[/?#@\s\\]/.test(hostPart)) return { ok: false, message: addressHelp };
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return { ok: false, message: addressHelp };
    return { ok: true, origin: url.origin };
  } catch {
    return { ok: false, message: addressHelp };
  }
}

/** A SHA-256 fingerprint in groups of four hex digits, for reading aloud and comparing. */
export function fingerprintGroups(sha256: string): string[] {
  const hex = sha256.replace(/[^0-9a-f]/gi, "").toUpperCase();
  return hex.match(/.{1,4}/g) ?? [];
}

/** The full fingerprint as lines of four groups each, the way the certificate page compares. */
export function fingerprintLines(sha256: string): string[][] {
  const groups = fingerprintGroups(sha256);
  const lines: string[][] = [];
  for (let index = 0; index < groups.length; index += 4) lines.push(groups.slice(index, index + 4));
  return lines;
}

/** The first two and last two groups: enough to recognise the certificate in a row. */
export function shortFingerprint(sha256: string | null): string | null {
  const groups = sha256 ? fingerprintGroups(sha256) : [];
  if (groups.length < 4) return null;
  return `${groups[0]} ${groups[1]} … ${groups[groups.length - 2]} ${groups[groups.length - 1]}`;
}

const dateFormat = new Intl.DateTimeFormat("zh-TW", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
const dateOf = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : "—");
export const validityText = (from: string | null, to: string | null) =>
  `${dateOf(from)} 至 ${dateOf(to)}`;

/** Control characters (C0 and DEL), which DSM and the server refuse. */
function hasControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

export function usernameProblem(username: string): string | null {
  const value = username.trim();
  if (!value) return "請輸入 DSM 帳號。";
  if (value.length > 64) return "帳號最多 64 個字元。";
  if (hasControlCharacter(value)) return "帳號不能含控制字元。";
  return null;
}

/** The DSM password rules the server checks too: 16–127 characters, no control characters. */
export function passwordProblem(password: string): string | null {
  if (password.length < 16) return "密碼至少需要 16 個字元。";
  if (password.length > 127) return "密碼最多 127 個字元。";
  if (hasControlCharacter(password)) return "密碼不能含控制字元。";
  return null;
}

/** A pasted CA certificate in PEM form; the server checks it again. */
export function caProblem(pem: string): string | null {
  const value = pem.trim();
  if (!value) return "請貼上 CA 憑證。";
  if (!value.includes("-----BEGIN CERTIFICATE-----") || value.length < 100)
    return "請貼上 PEM 格式的 CA 憑證。";
  return null;
}

/** Values to paste into DSM's generic OIDC profile; missing ones are left out. */
export function ssoRows(sso: NasConnection["sso"]): { label: string; value: string }[] {
  const rows: { label: string; value: string | null }[] = [
    { label: "探索網址", value: sso.discoveryUrl },
    { label: "用戶端 ID", value: sso.clientId },
    { label: "重新導向 URI", value: sso.redirectUri },
    { label: "範圍", value: sso.scopes },
    { label: "使用者名稱欄位", value: sso.usernameClaim },
  ];
  return rows.filter((row): row is { label: string; value: string } => Boolean(row.value));
}

/** Where a failed request belongs: the step, and the field when one is to blame. */
export type ConnectFailure = {
  step: ConnectStep;
  field?: "username" | "password";
  message: string;
};

type FailureRule = { step: ConnectStep | "network"; field?: "username" | "password"; text: string };

/**
 * Every stable error code of the connection routes, as one line at the field it concerns.
 * `network` codes belong to the address step while looking the certificate up, and to the
 * account step while saving. Nothing upstream is shown.
 */
const rules: Record<string, FailureRule> = {
  nas_origin_invalid: { step: "address", text: "請輸入 https 位址，例如 nas.local:5001。" },
  nas_address_refused: {
    step: "address",
    text: "這個位址不能用來連接 DSM，請改用 NAS 的內網位址。",
  },
  nas_unavailable: { step: "network", text: "連不上 DSM，請確認位址與網路。" },
  nas_timeout: { step: "network", text: "連到 DSM 逾時，請確認網路後再試。" },
  nas_invalid_response: { step: "network", text: "DSM 的回應格式不符，請確認位址指向 DSM。" },
  nas_response_limit: { step: "network", text: "DSM 的回應超過上限，請確認位址指向 DSM。" },
  nas_certificate_changed: { step: "trust", text: "憑證已改變，請重新檢查指紋後再信任。" },
  nas_certificate_untrusted: {
    step: "trust",
    text: "無法以這份 CA 驗證 DSM 憑證，請確認 CA 與憑證名稱。",
  },
  nas_ca_invalid: { step: "trust", text: "CA 憑證格式不正確，請貼上 PEM 格式的憑證。" },
  nas_login_failed: { step: "account", field: "password", text: "帳號或密碼不正確。" },
  nas_account_disabled_on_nas: {
    step: "account",
    field: "username",
    text: "這個 DSM 帳號已停用，請在 DSM 啟用後再試。",
  },
  nas_permission_denied: {
    step: "account",
    field: "username",
    text: "這個帳號不能登入 DSM，請改用專用的管理員帳號。",
  },
  nas_two_factor_required: {
    step: "account",
    field: "username",
    text: "這個帳號需要兩步驟驗證，請改用未開啟兩步驟驗證的專用帳號。",
  },
  nas_ip_blocked: {
    step: "account",
    text: "DSM 因登入失敗次數過多，封鎖了 Keyway 的位址，請稍後再試。",
  },
  nas_password_expired: {
    step: "account",
    field: "password",
    text: "這個帳號的密碼已過期，請先在 DSM 更新。",
  },
  nas_not_administrator: {
    step: "account",
    field: "username",
    text: "這個帳號不是 DSM 管理員，請改用專用的管理員帳號。",
  },
  nas_group_missing: { step: "account", text: "DSM 中找不到 Keyway 需要的群組，請先建立後再試。" },
  nas_managed_by_environment: {
    step: "account",
    text: "連線由伺服器的環境變數設定，無法在此變更。",
  },
  nas_not_connected: { step: "account", text: "尚未連接 NAS。" },
  oidc_storage_key_missing: {
    step: "account",
    text: "伺服器尚未設定加密金鑰，無法儲存 DSM 密碼。請管理員設定後再試。",
  },
  nas_secret_unreadable: {
    step: "account",
    text: "已儲存的 DSM 密碼無法解密，請重新輸入密碼後儲存。",
  },
  recent_login_required: { step: "account", text: "需要重新驗證身分，請再試一次。" },
  rate_limited: { step: "network", text: "操作太頻繁，請稍後再試。" },
  unauthorized: { step: "network", text: "登入已結束，請重新登入。" },
  forbidden: { step: "network", text: "目前帳號沒有執行此操作的權限。" },
};

/**
 * Where a failure from a connection request shows, and its one-line zh-Hant message. `phase` says
 * what was being done: `probe` (address step), `save` (account step) or `test`.
 */
export function connectFailure(
  code: string | null,
  phase: "probe" | "save" | "test",
): ConnectFailure {
  const rule = code ? rules[code] : undefined;
  if (!rule) {
    return {
      step: phase === "probe" ? "address" : "account",
      message: "暫時無法完成，請稍後再試。",
    };
  }
  const step = rule.step === "network" ? (phase === "probe" ? "address" : "account") : rule.step;
  return { step, ...(rule.field && { field: rule.field }), message: rule.text };
}

/** A failure message for a settings action (test, sync, disconnect). */
export const nasErrorMessage = (code: string | null) => connectFailure(code, "test").message;

/** Server-side problems of a saved connection, as one line each (see NasConnection.problem). */
export const connectionProblemText: Record<NonNullable<NasConnection["problem"]>, string> = {
  oidc_storage_key_missing: "伺服器尚未設定加密金鑰，NAS 連線暫時無法使用。",
  nas_secret_unreadable: "已儲存的 DSM 密碼無法解密，請重新連接 NAS。",
};
