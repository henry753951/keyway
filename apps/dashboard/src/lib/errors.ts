/**
 * An error whose message was written for people (in Chinese) and may be shown as is.
 * Anything else — browser DOMExceptions, TypeErrors, library errors — is English or
 * technical, so screens show their own fallback instead.
 */
export class UserFacingError extends Error {}

/** The message to show for a failure: ours if we wrote one, otherwise the fallback. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof UserFacingError && "code" in error) {
    if (error.code === "username_saml_identity_in_use")
      return "目前有 SAML 應用以使用者名稱作為 NameID。請先由管理員完成該應用與 SP 的既有身分遷移，再變更使用者名稱；不可只切換 NameID 設定。";
    if (error.code === "concurrent_change") return "帳號設定已被更新，請重新載入後再修改。";
    if (error.code === "username_exists") return "使用者名稱已被使用，請選擇其他名稱。";
    if (error.code === "username_conflict") return "使用者名稱已被更新，請重新載入後再修改。";
  }
  return error instanceof UserFacingError ? error.message : fallback;
}
