import type { AccessToken, TokenScope } from "./client";

export const DEFAULT_OVERLAP_HOURS = 1;
export const MAX_OVERLAP_HOURS = 24;

export function overlapHours(value: string) {
  if (!/^\d{1,2}$/.test(value)) return null;
  const hours = Number(value);
  return hours <= MAX_OVERLAP_HOURS ? hours : null;
}

type Lifetime = Pick<AccessToken, "previousValidUntil" | "expiresAt" | "revokedAt">;

export function previousDeadline(token: Lifetime, now = Date.now()) {
  if (token.revokedAt || !token.previousValidUntil) return null;
  const until = Math.min(
    Date.parse(token.previousValidUntil),
    token.expiresAt ? Date.parse(token.expiresAt) : Infinity,
  );
  return until > now ? new Date(until).toISOString() : null;
}

export function rotationNotice(token: Lifetime, now = Date.now()) {
  const until = previousDeadline(token, now);
  return until ? `舊密鑰將於 ${previousEnds(until)} 失效。` : "舊密鑰已失效。";
}

export const previousEnds = (until: string) =>
  new Date(until).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hour12: false,
    minute: "2-digit",
  });

export const rotatable = (scope: TokenScope, kind: AccessToken["kind"]) =>
  scope === "admin" ? kind === "SERVICE" : kind === "PERSONAL";
