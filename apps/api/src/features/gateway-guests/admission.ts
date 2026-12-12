import { createHmac, hkdfSync } from "node:crypto";
import { domainToASCII } from "node:url";

/**
 * Who of the people outside the lab may use a route: email normalization, the allow/deny
 * pattern grammar, the admission order and the per-app subject. Pure functions (unit-tested);
 * the database side is in store.ts.
 */

/** The longest anyone may stay signed in as a guest. */
export const GLOBAL_MAX_STAY_SECONDS = 30 * 86_400;
/** 「只在這次」: a browser-session cookie, still ended by the server after this long. */
export const SESSION_ONLY_SECONDS = 12 * 3_600;
/** What a guest may pick, in seconds; 0 is 「只在這次」. Bounded by the app's maximum. */
export const STAY_CHOICES = [0, 86_400, 7 * 86_400, 30 * 86_400] as const;

/** A normalized address (lower case, punycode domain), or null when it is not one. */
export function normalizeEmail(raw: string): string | null {
  const value = raw.trim();
  if (value.length > 254 || /[\s<>()[\],;:"\\]/.test(value)) return null;
  const at = value.lastIndexOf("@");
  if (at < 1 || at === value.length - 1) return null;
  const local = value.slice(0, at).toLowerCase();
  if (local.includes("@") || /[/?#%]/.test(value.slice(at + 1))) return null;
  const domain = domainToASCII(value.slice(at + 1).toLowerCase());
  if (
    !domain ||
    !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ||
    local.length > 64 ||
    local.length + 1 + domain.length > 254
  )
    return null;
  return `${local}@${domain}`;
}

export type Pattern =
  | { kind: "email"; value: string }
  /** `*@d`: exactly that domain. */
  | { kind: "domain"; value: string }
  /** `*@*.d`: any address under d (not d itself). */
  | { kind: "subdomains"; value: string };

export type PatternProblem = "invalid_pattern" | "too_broad";

/**
 * A pattern as stored, or why not. `*@*`, and domains with fewer than two literal labels
 * (`*@com`, `*@*.tw`), are too broad to be useful and are refused.
 */
export function parsePattern(
  raw: string,
): { pattern: Pattern; text: string } | { problem: PatternProblem } {
  const value = raw.trim().toLowerCase();
  if (!value.includes("*")) {
    const email = normalizeEmail(value);
    return email
      ? { pattern: { kind: "email", value: email }, text: email }
      : { problem: "invalid_pattern" };
  }
  const match = /^\*@(\*\.)?([^*@\s]+)$/.exec(value);
  if (!match) return { problem: value === "*@*" ? "too_broad" : "invalid_pattern" };
  if (/[/?#%:\\]/.test(match[2]!)) return { problem: "invalid_pattern" };
  const domain = domainToASCII(match[2]!);
  if (!domain || !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(domain)) return { problem: "invalid_pattern" };
  if (domain.split(".").length < 2) return { problem: "too_broad" };
  const pattern: Pattern = match[1]
    ? { kind: "subdomains", value: domain }
    : { kind: "domain", value: domain };
  return { pattern, text: `*@${match[1] ? "*." : ""}${domain}` };
}

/** A pattern that admits many organizations (any subdomain), shown with a warning. */
export const broadPattern = (text: string) => text.startsWith("*@*.");

export function patternMatches(pattern: Pattern, email: string): boolean {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (pattern.kind === "email") return email === pattern.value;
  if (pattern.kind === "domain") return domain === pattern.value;
  return domain.endsWith(`.${pattern.value}`);
}

export type GrantView = {
  status: "ACTIVE" | "REVOKED";
  expiresAt: Date | null;
  /** PATTERN: created by an ALLOW rule, so it stands only while the rules still admit the address. */
  source?: "PATTERN" | "INVITE" | "LIST" | "REQUEST";
} | null;

/** What the rules say about an address: a DENY rule wins over every ALLOW rule. */
export function patternDecision(
  patterns: readonly { effect: "ALLOW" | "DENY"; pattern: string }[],
  email: string,
): "allow" | "deny" | "none" {
  const matches = (effect: "ALLOW" | "DENY") =>
    patterns.some((row) => {
      if (row.effect !== effect) return false;
      const parsed = parsePattern(row.pattern);
      return "pattern" in parsed && patternMatches(parsed.pattern, email);
    });
  if (matches("DENY")) return "deny";
  return matches("ALLOW") ? "allow" : "none";
}

export type Admission =
  | { admitted: true; reason: "guest_list" | "pattern"; createGrant: boolean }
  | { admitted: false; reason: "revoked" | "expired" | "denied_pattern" | "not_admitted" };

/**
 * The admission order: a revoked grant denies; an active, unexpired grant from the guest list admits;
 * then a DENY pattern denies; then an ALLOW pattern admits (and a PATTERN grant is created). A PATTERN
 * grant is derived from the rules, so it admits only while they still admit the address:
 * a DENY rule or the loss of every matching ALLOW rule ends it. An expired grant stays expired: an
 * invitation's end is not renewed by a pattern.
 */
export function admission(
  grant: GrantView,
  patterns: readonly { effect: "ALLOW" | "DENY"; pattern: string }[],
  email: string,
  now: Date,
): Admission {
  if (grant?.status === "REVOKED") return { admitted: false, reason: "revoked" };
  const rules = patternDecision(patterns, email);
  if (grant?.source === "PATTERN") {
    if (rules === "deny") return { admitted: false, reason: "denied_pattern" };
    if (rules === "none") return { admitted: false, reason: "not_admitted" };
  }
  if (grant && (!grant.expiresAt || grant.expiresAt > now))
    return { admitted: true, reason: "guest_list", createGrant: false };
  if (grant) return { admitted: false, reason: "expired" };
  if (rules === "deny") return { admitted: false, reason: "denied_pattern" };
  if (rules === "allow") return { admitted: true, reason: "pattern", createGrant: true };
  return { admitted: false, reason: "not_admitted" };
}

/** Keys for guests, derived from OIDC_STORAGE_KEY (never stored). */
export function guestKeys(storageKey: string) {
  const derive = (info: string) => Buffer.from(hkdfSync("sha256", storageKey, "", info, 32));
  return {
    subject: derive("keyway-guest-sub/v1"),
    flow: derive("keyway-guest-flow/v1"),
  };
}
export type GuestKeys = ReturnType<typeof guestKeys>;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/**
 * The guest's `sub` for one app: the same for that app and email across revoke, restore and
 * deletion, different in every other app (apps cannot link a guest across each other).
 */
export function guestSubject(key: Buffer, routeId: string, email: string): string {
  const mac = createHmac("sha256", key).update(`${routeId}\n${email}`).digest();
  return `external:${base32(mac).slice(0, 26)}`;
}

/** The stay a guest picked, bounded by the app's maximum and the global cap (seconds). */
export function boundedStay(
  chosen: number,
  maxSeconds: number,
): { seconds: number; persistent: boolean } {
  if (chosen <= 0)
    return { seconds: Math.min(SESSION_ONLY_SECONDS, maxSeconds), persistent: false };
  return { seconds: Math.min(chosen, maxSeconds, GLOBAL_MAX_STAY_SECONDS), persistent: true };
}
