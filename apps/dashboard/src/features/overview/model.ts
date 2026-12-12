import type { DirectoryApp } from "@/api/contract";
import type { AccessToken } from "@/features/access-tokens/client";
import type { GatewaySync } from "@/features/app-routes/client";

/**
 * What the overviews ask of the person, as plain data so the rules can
 * be tested. Every item leads to the page where it is fixed. A `null` input is a read that has
 * not answered (or failed): it adds nothing rather than a guess.
 */
export type Attention = {
  id: string;
  tone: "bad" | "warn" | "info";
  title: string;
  detail?: string;
  href: string;
  /** The link's words, e.g. 「查看」. */
  action: string;
};

const DAY = 86_400_000;

/** Favorites first, then the most recently opened; at most `limit`. */
export function quickLaunch(apps: readonly DirectoryApp[], limit = 6): DirectoryApp[] {
  const opened = (app: DirectoryApp) => Date.parse(app.lastOpenedAt ?? "") || 0;
  return apps
    .filter((app) => app.favorite || app.lastOpenedAt)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || opened(b) - opened(a))
    .slice(0, limit);
}

/** Personal tokens that stop working within a week (and are not revoked or already expired). */
export function expiringTokens(tokens: readonly AccessToken[], now = Date.now()): AccessToken[] {
  return tokens.filter((token) => {
    if (token.revokedAt || !token.expiresAt) return false;
    const left = Date.parse(token.expiresAt) - now;
    return left > 0 && left <= 7 * DAY;
  });
}

export function workspaceAttention(
  input: {
    passkeys: number | null;
    tokens: readonly AccessToken[] | null;
  },
  now = Date.now(),
): Attention[] {
  const items: Attention[] = [];
  if (input.passkeys === 0)
    items.push({
      id: "passkey",
      tone: "info",
      title: "新增 Passkey",
      href: "/security/passkeys",
      action: "新增",
    });
  const expiring = input.tokens ? expiringTokens(input.tokens, now) : [];
  if (expiring.length)
    items.push({
      id: "tokens",
      tone: "warn",
      title:
        expiring.length === 1
          ? `權杖「${expiring[0]!.name}」快到期`
          : `${expiring.length} 個權杖快到期`,
      href: "/security/tokens",
      action: "查看",
    });
  return items;
}

/** Routes the gateways do not serve, and gateways that are offline or report an error. */
export function syncProblems(sync: GatewaySync): { routes: number; gateways: number } {
  const routes = new Set([
    ...sync.notServed.map((item) => item.routeId),
    ...sync.agents
      .filter((agent) => agent.online)
      .flatMap((agent) => agent.routeErrors.map((error) => error.routeId)),
  ]);
  const gateways = sync.agents.filter((agent) => !agent.online || agent.lastError).length;
  return { routes: routes.size, gateways };
}

export function consoleAttention(input: {
  /** Accounts waiting for their first sign-in (待啟用), counted by the API. */
  pendingUsers: number | null;
  /** Active accounts without a Passkey. */
  passkeyless?: number | null;
  sync: GatewaySync | null;
}): Attention[] {
  const items: Attention[] = [];
  if (input.sync) {
    const problems = syncProblems(input.sync);
    if (problems.routes)
      items.push({
        id: "routes-unserved",
        tone: "bad",
        title: `${problems.routes} 條路由沒有生效`,
        href: "/admin/routes",
        action: "查看自架服務",
      });
    if (problems.gateways)
      items.push({
        id: "gateways",
        tone: "warn",
        title: `${problems.gateways} 個閘道離線或回報錯誤`,
        href: "/admin/routes",
        action: "查看閘道",
      });
  }
  if (input.pendingUsers)
    items.push({
      id: "pending-users",
      tone: "info",
      title: `${input.pendingUsers} 個帳號待啟用`,
      href: "/admin/users?status=PENDING",
      action: "查看帳號",
    });
  if (input.passkeyless)
    items.push({
      id: "passkeyless",
      tone: "info",
      title: `${input.passkeyless} 個帳號還沒有 Passkey`,
      href: "/admin/users?status=ACTIVE&passkey=no",
      action: "查看帳號",
    });
  return items;
}
