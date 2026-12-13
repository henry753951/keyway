import type { AuditEvent, DirectoryApp } from "@/api/contract";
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
  alerts?: readonly { severity: "critical" | "warning" }[];
  down?: number;
  /** Accounts waiting for their first sign-in (待啟用), counted by the API. */
  pendingUsers: number | null;
  /** Active accounts without a Passkey. */
  passkeyless?: number | null;
  sync: GatewaySync | null;
}): Attention[] {
  const items: Attention[] = [];
  if (input.alerts?.length)
    items.push({
      id: "alerts",
      tone: input.alerts.some((alert) => alert.severity === "critical") ? "bad" : "warn",
      title: `${input.alerts.length} 項系統告警`,
      href: "/status",
      action: "查看告警",
    });
  if (input.down)
    items.push({
      id: "down",
      tone: "bad",
      title: `${input.down} 個服務無法連線`,
      href: "/status",
      action: "查看服務",
    });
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

/**
 * The audit events a lab admin checks once a day (管理總覽's 最近活動): sign-in approvals,
 * permission, account, app and route changes, and every failure. Routine sign-ins and the
 * dashboard's own noise (slow requests, page errors, rate limits) are left out.
 */
const changeAreas = [
  "auth.device_approval",
  "account.device_approval",
  "session.",
  "passkey.",
  "identity.",
  "mfa.",
  "admin.",
  "user.",
  "application.",
  "app_route.",
  "proxy_route_draft.",
  "gateway.",
  "access_token.",
  "api_token.",
  "sign_in.",
  "automation.",
  "nas.",
  "github.",
  "operator.",
  "bootstrap.",
  "personal_prefix.",
];
const noise = ["dashboard.", "api.rate_limited"];

export function isImportantEvent(event: Pick<AuditEvent, "action" | "outcome">): boolean {
  if (noise.some((prefix) => event.action.startsWith(prefix))) return false;
  if (event.outcome === "failure") return true;
  return changeAreas.some((prefix) => event.action.startsWith(prefix));
}

/** The newest important events, in their order (newest first), at most `limit`. */
export function importantActivity<T extends Pick<AuditEvent, "action" | "outcome">>(
  events: readonly T[],
  limit = 4,
): T[] {
  return events.filter(isImportantEvent).slice(0, limit);
}
