import type { ProviderKey } from "@/api/contract";

export type ReauthMode = "general" | "strong";
/** A recent timestamp by itself says nothing about the strength of the last verification. */
export function canSkipReauth(mode: ReauthMode, recentUntil: string | null, now = Date.now()) {
  return mode === "general" && recentUntil !== null && Date.parse(recentUntil) > now + 5_000;
}

export type ReauthMethod = "passkey" | "email" | ProviderKey | "totp" | "recovery";

/**
 * The account's ways to re-verify, strongest first. The first one is offered as the dialog's
 * single primary action; the rest are quiet alternatives. An email code only when the server
 * sends mail; GitHub / Discord when linked; the authenticator and its recovery codes only
 * when enrolled. Null when there is none.
 */
export function reauthMethods(
  status: {
    passkey: boolean;
    emailCode: boolean;
    mfa: boolean;
    providers?: readonly ProviderKey[];
  },
  mode: ReauthMode = "general",
): {
  primary: ReauthMethod;
  others: ReauthMethod[];
} | null {
  const all: ReauthMethod[] = [
    ...(status.passkey ? (["passkey"] as const) : []),
    ...(status.emailCode ? (["email"] as const) : []),
    ...(status.providers ?? []),
    ...(status.mfa ? (["totp", "recovery"] as const) : []),
  ];
  const [primary, ...others] =
    mode === "strong" ? all.filter((method) => method === "passkey" || method === "totp") : all;
  return primary ? { primary, others } : null;
}

/** Whether a typed code is complete enough to submit for the given method. */
export const isProviderMethod = (method: ReauthMethod): method is ProviderKey =>
  method === "github" || method === "discord";

export function codeReady(method: ReauthMethod, code: string): boolean {
  if (method === "email") return /^\d{8}$/.test(code);
  if (method === "totp") return /^\d{6}$/.test(code);
  if (method === "recovery") return code.trim().length >= 8;
  return false;
}
