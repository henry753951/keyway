import { rewriteUrl } from "@/lib/navigation/history";
import type { ProviderKey } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";

/** What Keyway reported after a GitHub / Discord round trip, taken once from the URL. */
export type OAuthResult =
  | { kind: "linked"; provider: ProviderKey }
  | { kind: "reauthed"; provider: ProviderKey }
  /** `invited`: the round trip accepted an invitation (offer a Passkey next). */
  | { kind: "signed-in"; invited: boolean }
  | { kind: "second-step" }
  | { kind: "error"; message: string };

const errorText = (code: string, name: string): string =>
  ({
    not_linked: `這個 ${name} 帳號還沒有連結到 Keyway 帳號。請先用其他方式登入，再到「安全」頁連結。`,
    denied: `已取消 ${name} 授權。`,
    provider: `${name} 暫時無法完成驗證，請稍後再試。`,
    state: "這次登入流程已過期或無效，請重新開始。",
    session: "登入狀態已變更，請重新整理頁面後再試一次。",
    wrong_account: `這不是連結到你帳號的 ${name} 帳號，請改用已連結的帳號。`,
    identity_taken: `這個 ${name} 帳號已連結到另一個 Keyway 帳號。`,
    already_linked: `你已經連結過 ${name} 帳號。`,
    invite: "邀請連結無效或已過期，請向管理員索取新的連結。",
  })[code] ?? `${name} 驗證沒有完成，請再試一次。`;

/** The result a GitHub / Discord round trip put in the landing page's query. */
export function readOAuthResult(params: URLSearchParams): OAuthResult | null {
  const provider = params.get("provider") ?? params.get("linked") ?? params.get("reauthed");
  const name =
    provider === "github" || provider === "discord" ? providerLabel[provider] : "外部帳號";
  const error = params.get("oauth_error");
  if (error) return { kind: "error", message: errorText(error, name) };
  const linked = params.get("linked");
  if (linked === "github" || linked === "discord") return { kind: "linked", provider: linked };
  const reauthed = params.get("reauthed");
  if (reauthed === "github" || reauthed === "discord")
    return { kind: "reauthed", provider: reauthed };
  if (params.has("signed_in"))
    return { kind: "signed-in", invited: params.get("setup") === "passkey" };
  if (params.get("mfa") === "required") return { kind: "second-step" };
  return null;
}

/**
 * Reads and removes the result parameters, so a reload does not show the message again.
 * `returnTo` stays: the app continuation still needs it.
 */
export function takeOAuthResult(): OAuthResult | null {
  const url = new URL(window.location.href);
  const result = readOAuthResult(url.searchParams);
  if (!result) return null;
  for (const key of ["oauth_error", "provider", "linked", "reauthed", "signed_in", "setup", "mfa"])
    url.searchParams.delete(key);
  rewriteUrl(url.pathname + url.search + url.hash);
  return result;
}
