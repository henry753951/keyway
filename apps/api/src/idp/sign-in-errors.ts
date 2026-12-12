/**
 * Why a single sign-on request cannot continue, in one plain line for the person who opened it
 * (what happened and what to do; no protocol codes). The returned text is markup for
 * `statusPage`: every value that came from the request is escaped here.
 */
import { escapeHtml } from "../lib/html-page.ts";

/** The generic line, for anything not named below. */
export const GENERIC_REASON = "登入要求無效或已過期，請返回原應用重新開始。";

const ssoSettings = "管理員可以在應用的「單一登入」設定加入。";

/** What Keyway knows about the app a failed OIDC request named, if anything. */
export type RequestedApp = { enabled: boolean; revoked: boolean } | null;

/**
 * The reason for an OIDC error that oidc-provider renders (it renders only what it cannot send
 * back to the app: an unknown client, an unregistered redirect_uri, an expired interaction…).
 * `requested`: the app looked up by the request's client_id when oidc-provider found no client.
 */
export function oidcFailureReason(
  out: { error?: unknown; error_description?: unknown },
  params: { redirect_uri?: unknown } | undefined,
  requested: RequestedApp | undefined,
): string {
  const error = typeof out.error === "string" ? out.error : "";
  const description = typeof out.error_description === "string" ? out.error_description : "";
  if (error === "invalid_redirect_uri") {
    const host = requestHost(params?.redirect_uri);
    return host
      ? `登入位址 <code>${escapeHtml(host)}</code> 沒有登記在這個應用。${ssoSettings}`
      : `這個登入位址沒有登記在這個應用。${ssoSettings}`;
  }
  if (error === "invalid_client") {
    if (requested && !requested.enabled) return "這個應用目前已停用，請聯絡管理員。";
    if (requested?.revoked) return "這個應用的單一登入憑證已撤銷，請聯絡管理員。";
    return "這個應用沒有在單一入口登記，請聯絡管理員。";
  }
  if (/requires PKCE|code_challenge/.test(description))
    return "這個應用的登入要求缺少 PKCE。管理員可以在應用端開啟 PKCE。";
  if (
    /session not found|has expired|interaction session/i.test(description) ||
    error === "session_not_found"
  )
    return "這次登入已過期，請返回原應用重新開始。";
  return GENERIC_REASON;
}

/**
 * Only the host of a requested address is ever shown, and only a plausible one: a phishing link
 * cannot put its own sentence on Keyway's page through it.
 */
function requestHost(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i.test(url.host) ? url.host : null;
  } catch {
    return null;
  }
}

/** Why a SAML AuthnRequest was refused, when the check that refused it knows. */
export type SamlReason = "expired" | "acs" | "issuer" | "destination" | "signature" | "malformed";

/** A refused SAML request with its reason; anything else thrown reads as `malformed`. */
export class SamlRequestError extends Error {
  readonly reason: SamlReason;
  constructor(reason: SamlReason, message: string) {
    super(message);
    this.name = "SamlRequestError";
    this.reason = reason;
  }
}

const samlReasons: Record<SamlReason, string> = {
  expired: "這次登入要求已過期，請返回原應用重新開始。",
  acs: "應用要求的回傳位址沒有登記。管理員可以在應用的「單一登入」設定更新 SP metadata。",
  issuer:
    "登入要求的 Entity ID 與這個應用不符。管理員可以在應用的「單一登入」設定更新 SP metadata。",
  destination: "應用送出登入要求的網址不是這個應用的 SSO 網址，請管理員在應用端更新。",
  signature: "登入要求的簽章無法驗證。管理員可以在應用的「單一登入」設定更新 SP metadata。",
  malformed: GENERIC_REASON,
};

/** The line for a refused SAML request. */
export function samlFailureReason(error: unknown): string {
  if (error instanceof SamlRequestError) return samlReasons[error.reason];
  // samlify's own signature check (ERR_FAILED_TO_VERIFY_SIGNATURE and the like).
  if (error instanceof Error && /SIGNATURE/i.test(error.message)) return samlReasons.signature;
  return GENERIC_REASON;
}
