import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "__Host-keyway_session";
// Central sign-in lasts 30 days so apps can renew silently the next day; revocation,
// account disabling and role changes still apply immediately to every renewal.
export const SESSION_SECONDS = 60 * 60 * 24 * 30;
export const RECOVERY_SESSION_SECONDS = 300;

/** All protected services share the same session state policy. Recovery is opt-in. */
export function isActiveSession<
  T extends {
    revokedAt: Date | null;
    expiresAt: Date;
    recoveryOnly: boolean;
    user: { status: string; mfaRecoveryRequired: boolean };
  },
>(session: T | null | undefined, allowRecovery = false): session is T {
  return Boolean(
    session &&
    !session.revokedAt &&
    session.expiresAt > new Date() &&
    session.user.status === "ACTIVE" &&
    (allowRecovery || (!session.recoveryOnly && !session.user.mfaRecoveryRequired)),
  );
}

export function sessionCookieName(origin: string): string {
  return new URL(origin).protocol === "https:" ? SESSION_COOKIE : "keyway_session_dev";
}

export function randomCode(): string {
  return randomInt(0, 100_000_000).toString().padStart(8, "0");
}

export function codeDigest(secret: string, challengeId: string, code: string): string {
  return createHmac("sha256", secret).update(`${challengeId}:${code}`).digest("hex");
}

export function sessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sessionDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Existing five-minute rule for changing the signed-in person's authentication methods. */
export const RECENT_SIGN_IN_MS = 300_000;
export function isRecentSignIn(verifiedAt: Date, now = Date.now()): boolean {
  return now - verifiedAt.getTime() <= RECENT_SIGN_IN_MS;
}

export function equalHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function normalizedIdentity(value: string): string {
  return value.trim().toLowerCase();
}

export function hasAdminRole(auth: { roles: readonly string[] } | null): boolean {
  return auth?.roles.includes("admin") ?? false;
}

export function removesActiveAdmin(
  status: string,
  roles: readonly string[],
  nextStatus: string | undefined,
  nextRoles: readonly string[] | undefined,
): boolean {
  return (
    status === "ACTIVE" &&
    roles.includes("admin") &&
    (nextStatus === "DISABLED" || (nextRoles !== undefined && !nextRoles.includes("admin")))
  );
}

export function isSafeReturnPath(path: string): boolean {
  return (
    path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && !/[\r\n]/.test(path)
  );
}

/** One cookie's raw value from a `Cookie` request header (for the node:http identity servers). */
export function cookieFromHeader(header: string | undefined, name: string): string | undefined {
  for (const entry of (header ?? "").split(";")) {
    const [key, value] = entry.trim().split("=");
    if (key === name) return value;
  }
  return undefined;
}
