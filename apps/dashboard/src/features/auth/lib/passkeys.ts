import {
  getPasskeyLoginOptions,
  getPasskeyRegistrationOptions,
  getReauthPasskeyOptions,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
  verifyReauthPasskey,
} from "@/api/client";
import type { Me, Passkey, ReauthResult } from "@/api/contract";
import { errorMessage, UserFacingError } from "@/lib/errors";

function ensureWebAuthn(): void {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function" ||
    typeof PublicKeyCredential.parseCreationOptionsFromJSON !== "function"
  ) {
    throw new UserFacingError(
      "此瀏覽器尚未支援所需的 Passkey 功能；請更新瀏覽器或改用其他登入方式。",
    );
  }
}

function credentialJSON(value: Credential | null): PublicKeyCredentialJSON {
  if (!(value instanceof PublicKeyCredential)) throw new UserFacingError("未取得 Passkey 憑證。");
  return value.toJSON();
}

export type IssuedChallenge = { challengeId: string; options: unknown };

/** Sign-in options; fetch them ahead with useChallengeCache. */
export const getBoundLoginOptions = () => getPasskeyLoginOptions();
/** Re-verification options. */
export const getBoundReauthOptions = () => getReauthPasskeyOptions();

function requestOptions(issued: IssuedChallenge): PublicKeyCredentialRequestOptions {
  return PublicKeyCredential.parseRequestOptionsFromJSON(
    issued.options as PublicKeyCredentialRequestOptionsJSON,
  );
}

/**
 * Signs in with a Passkey picked in the browser's own sheet. Pass a challenge fetched ahead
 * of time (see `useChallengeCache`): then `navigator.credentials.get()` runs synchronously
 * inside the click, while WebKit still counts it as the person's action. Without one it is
 * fetched first, which works in Chromium and Firefox but can fail in Safari.
 */
export async function loginWithPasskey(ready: IssuedChallenge | null = null): Promise<Me> {
  ensureWebAuthn();
  const issued = ready ?? (await getBoundLoginOptions());
  const credential = credentialJSON(
    await navigator.credentials.get({ publicKey: requestOptions(issued) }),
  );
  const me = await verifyPasskeyLogin(issued.challengeId, credential);
  return me;
}

/**
 * Passkey autofill: while the sign-in field is focused, the browser lists every account on
 * this device that has a Passkey for this site, and the person picks one there.
 * Resolves with the signed-in account, or null when unsupported, unavailable or aborted:
 * it is opportunistic, so only a failure after someone picked an account is reported.
 * The challenge lives two minutes, so the caller re-arms it on a timer.
 */
export async function conditionalPasskeyLogin(
  signal: AbortSignal,
  ready: IssuedChallenge | null = null,
): Promise<Me | null> {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function" ||
    !(await PublicKeyCredential.isConditionalMediationAvailable?.())
  )
    return null;
  let issued: IssuedChallenge;
  try {
    // A challenge fetched ahead registers the request at once, before the person can pick an
    // account in the browser's list; fetching it here leaves a moment where a pick does nothing.
    issued = ready ?? (await getBoundLoginOptions());
  } catch {
    return null;
  }
  if (signal.aborted) return null;
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: requestOptions(issued),
      mediation: "conditional",
      signal,
    });
  } catch (error) {
    // Aborted, or the browser declined autofill (e.g. no Passkey here, or the sheet was
    // dismissed): nothing the person asked for failed, so nothing is reported.
    if (
      signal.aborted ||
      (error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name))
    )
      return null;
    throw error;
  }
  const json = credentialJSON(credential);
  const me = await verifyPasskeyLogin(issued.challengeId, json);
  return me;
}

export async function registerPasskey(): Promise<Passkey> {
  ensureWebAuthn();
  const { challengeId, options } = await getPasskeyRegistrationOptions();
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    options as PublicKeyCredentialCreationOptionsJSON,
  );
  // Security keys only get a PRF (hmac-secret) when asked at creation; it lets this Passkey
  // keep the NAS password's encrypted copy. Authenticators without it ignore the request.
  publicKey.extensions = { ...publicKey.extensions, prf: {} };
  const credential = credentialJSON(await navigator.credentials.create({ publicKey }));
  return verifyPasskeyRegistration(challengeId, credential);
}

/**
 * Proves it is still this account with one of its own Passkeys (re-verification). As with
 * sign-in, a challenge fetched ahead keeps `get()` inside the click for WebKit.
 */
export async function reverifyWithPasskey(
  ready: IssuedChallenge | null = null,
): Promise<ReauthResult> {
  ensureWebAuthn();
  const issued = ready ?? (await getBoundReauthOptions());
  const credential = credentialJSON(
    await navigator.credentials.get({ publicKey: requestOptions(issued) }),
  );
  const result = await verifyReauthPasskey(issued.challengeId, credential);
  return result;
}

/**
 * Nobody dismisses a Passkey sheet this fast. A refusal sooner than this after the click means
 * the browser declined to open one, e.g. WebKit while it was still closing an aborted autofill
 * request, or after the click's user activation had lapsed; pressing again usually works.
 */
const REFUSED_WITHOUT_SHEET_MS = 800;

export function refusedWithoutSheet(error: unknown, elapsedMs: number): boolean {
  return (
    elapsedMs < REFUSED_WITHOUT_SHEET_MS &&
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "AbortError")
  );
}

export const PRESS_AGAIN = "Passkey 視窗沒有開啟，請再按一次。";

/** Browser WebAuthn failures arrive as English DOMExceptions; say what happened in Chinese. */
const passkeyFailures: Record<string, string> = {
  NotAllowedError: "Passkey 操作已取消或逾時。",
  AbortError: "Passkey 操作已中止。",
  SecurityError:
    "目前的網址無法使用 Passkey。Passkey 需要以網域名稱開啟（本機開發請用 localhost，不能用 127.0.0.1 等 IP 位址）。",
  InvalidStateError: "這個裝置或密碼管理器已經註冊過此帳號的 Passkey。",
  NotSupportedError: "此裝置或瀏覽器不支援所要求的 Passkey 類型。",
  ConstraintError: "此裝置無法完成使用者驗證；請確認已設定螢幕鎖定或生物辨識。",
};

export function passkeyError(error: unknown): string {
  if (error instanceof DOMException && passkeyFailures[error.name])
    return passkeyFailures[error.name];
  return errorMessage(error, "Passkey 操作暫時無法完成，請稍後再試或改用其他登入方式。");
}
