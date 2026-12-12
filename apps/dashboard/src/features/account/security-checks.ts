import type { AccountSession, LinkedIdentity, MfaStatus, Passkey } from "@/api/contract";
import type { AccessToken } from "@/features/access-tokens/client";

/**
 * 帳號安全 › 概覽: one line per protection, with what to do next. Pure, so the rules can be
 * tested; the page draws the rows and runs the fixes.
 *
 * - `done`: in place.
 * - `todo`: missing; the row offers the fix.
 * - `warn`: in place but needs attention (codes running out, tokens about to expire).
 * - `info`: worth a look, nothing wrong (other signed-in devices).
 */
export type CheckState = "done" | "todo" | "warn" | "info";

/** The fix a row offers: run here (add a passkey) or open the tab that does it. */
export type CheckFix = { kind: "add-passkey" } | { kind: "open"; href: string };

export type SecurityCheck = {
  id: "passkey" | "authenticator" | "recovery" | "fallback" | "sessions" | "tokens";
  state: CheckState;
  title: string;
  detail: string;
  fix?: { label: string; action: CheckFix };
  /** The tab with the details, for rows without a fix. */
  href: string;
};

/** Each read, or undefined while it loads or when it failed (its row is then left out). */
export type CheckInput = {
  passkeys?: Passkey[];
  mfa?: MfaStatus;
  identities?: LinkedIdentity[];
  sessions?: AccountSession[];
  tokens?: AccessToken[];
  now?: number;
};

const DAY = 86_400_000;
const EXPIRY_WARNING_DAYS = 14;
const LOW_RECOVERY_CODES = 3;

const live = (token: AccessToken, now: number) =>
  !token.revokedAt && (token.expiresAt === null || Date.parse(token.expiresAt) > now);

export function securityChecks(input: CheckInput): SecurityCheck[] {
  const now = input.now ?? Date.now();
  const checks: SecurityCheck[] = [];
  const { passkeys, mfa, identities, sessions, tokens } = input;

  if (passkeys)
    checks.push(
      passkeys.length > 0
        ? {
            id: "passkey",
            state: "done",
            title: "Passkey",
            detail: `${passkeys.length} 把`,
            href: "/security/passkeys",
          }
        : {
            id: "passkey",
            state: "todo",
            title: "新增 Passkey",
            detail: "未設定",
            fix: { label: "新增", action: { kind: "add-passkey" } },
            href: "/security/passkeys",
          },
    );

  if (mfa?.available) {
    checks.push(
      mfa.totpEnabled
        ? {
            id: "authenticator",
            state: "done",
            title: "驗證器",
            detail: "已開啟",
            href: "/security/authenticator",
          }
        : {
            id: "authenticator",
            state: "todo",
            title: "設定驗證器",
            detail: "未開啟",
            fix: {
              label: "設定",
              action: { kind: "open", href: "/security/authenticator?setup=1" },
            },
            href: "/security/authenticator",
          },
    );
    if (mfa.totpEnabled && mfa.recoveryCodesRemaining <= LOW_RECOVERY_CODES)
      checks.push({
        id: "recovery",
        state: "warn",
        title: "復原碼快用完",
        detail: `剩 ${mfa.recoveryCodesRemaining} 組`,
        fix: { label: "重新產生", action: { kind: "open", href: "/security/authenticator" } },
        href: "/security/authenticator",
      });
  }

  // A second way in, so losing one device does not lock the account (only an administrator's
  // recovery link helps then).
  if (passkeys && identities) {
    const ways = passkeys.length + identities.length;
    if (ways === 1)
      checks.push({
        id: "fallback",
        state: "info",
        title: "備用登入方式",
        detail: "只有一種登入方式",
        fix: { label: "連結帳號", action: { kind: "open", href: "/security/linked" } },
        href: "/security/linked",
      });
  }

  if (sessions) {
    const others = sessions.filter(
      (session) => !session.current && Date.parse(session.expiresAt) > now,
    );
    checks.push({
      id: "sessions",
      state: others.length > 0 ? "info" : "done",
      title: "登入裝置",
      detail: others.length > 0 ? `另有 ${others.length} 台` : "只有這台",
      href: "/security/sessions",
    });
  }

  if (tokens) {
    const active = tokens.filter((token) => live(token, now));
    const expiring = active.filter(
      (token) =>
        token.expiresAt !== null && Date.parse(token.expiresAt) - now <= EXPIRY_WARNING_DAYS * DAY,
    );
    const idle = active.filter(
      (token) => now - Date.parse(token.lastUsedAt ?? token.createdAt) > 90 * DAY,
    );
    if (expiring.length > 0 || idle.length > 0)
      checks.push({
        id: "tokens",
        state: "warn",
        title: "檢查權杖",
        detail: [
          expiring.length > 0 && `${expiring.length} 個快到期`,
          idle.length > 0 && `${idle.length} 個閒置`,
        ]
          .filter(Boolean)
          .join("；"),
        fix: {
          label: "檢視",
          action: {
            kind: "open",
            href:
              expiring.length + idle.length === 1
                ? `/security/tokens/t/${(expiring[0] ?? idle[0])!.id}`
                : "/security/tokens",
          },
        },
        href: "/security/tokens",
      });
    else if (active.length > 0)
      checks.push({
        id: "tokens",
        state: "done",
        title: "權杖",
        detail: `${active.length} 個`,
        href: "/security/tokens",
      });
  }

  // What needs doing first, then the rest in a stable order.
  const rank: Record<CheckState, number> = { todo: 0, warn: 1, info: 2, done: 3 };
  return checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank[a.check.state] - rank[b.check.state] || a.index - b.index)
    .map(({ check }) => check);
}

/** How many rows ask for something (the 概覽 tab's count). */
export const pendingChecks = (checks: SecurityCheck[]) =>
  checks.filter((check) => check.state === "todo" || check.state === "warn").length;
