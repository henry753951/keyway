import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { HOSTNAME_LABEL, RESERVED_LABELS } from "./gateway-config.ts";

/*
 * A member's personal address prefix (個人網址, 2026-12-09). MEMBER routes are
 * `<label>.<prefix>.<suffix>`. The prefix is stored (PersonalPrefix), starts as the username
 * (normalized) and moves only when the member changes it, with all their addresses. This file is
 * the pure part (normalization, validation, names) plus the lookups both the route service and
 * the admin endpoints share.
 */

/** Labels a prefix may never take: the reserved hostname labels plus the zone names. */
export const PERSONAL_PREFIX_RESERVED: ReadonlySet<string> = new Set([
  ...RESERVED_LABELS,
  "infra",
  "int",
  "apps",
  "www",
]);

/** The prefix a username starts with: lowercase, `.` and `_` as `-`, other characters dropped. */
export function prefixFromUsername(username: string): string {
  const base = username
    .toLowerCase()
    .replace(/[._]/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  const trimmed = base.replace(/^-+/, "").slice(0, 63).replace(/-+$/, "");
  return trimmed || "member";
}

/** A collision gets a numeric suffix: `base-2`, `base-3`, … at most 63 characters. */
export function withCollisionSuffix(base: string, n: number): string {
  const suffix = `-${n}`;
  return `${base.slice(0, 63 - suffix.length).replace(/-+$/, "")}${suffix}`;
}

/** The first free prefix a username gets (`isFree` checks the database side). */
export async function defaultPrefix(
  username: string,
  isFree: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const base = prefixFromUsername(username);
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : withCollisionSuffix(base, n);
    if (await isFree(candidate)) return candidate;
  }
}

export type PrefixProblem =
  | "prefix_invalid"
  | "prefix_reserved"
  /** Another member holds it, or a reserved prefix of a deleted member. */
  | "prefix_taken"
  /** An existing LAB route uses this label under the same suffixes. */
  | "prefix_is_lab_label";

/** The rules a prefix must meet on its own (no database). Null when it passes. */
export function prefixFormatProblem(prefix: string): "prefix_invalid" | "prefix_reserved" | null {
  if (prefix.length > 63 || !HOSTNAME_LABEL.test(prefix)) return "prefix_invalid";
  if (PERSONAL_PREFIX_RESERVED.has(prefix)) return "prefix_reserved";
  return null;
}

/** The DNS names a prefix owns under each suffix: `*.<prefix>.<suffix>`, once per suffix. */
export function prefixWildcards(prefix: string, suffixes: readonly string[]): string[] {
  return [...new Set(suffixes)].map((suffix) => `*.${prefix}.${suffix}`);
}

/** A stored prefix row read back by the endpoints and the route service. */
/** Whether `candidate` is free for a new holder: no row, no LAB label, no member route on it. */
export async function prefixIsFree(
  tx: Prisma.TransactionClient,
  candidate: string,
): Promise<boolean> {
  if (PERSONAL_PREFIX_RESERVED.has(candidate)) return false;
  const [row, lab, member] = await Promise.all([
    tx.personalPrefix.findUnique({ where: { prefix: candidate }, select: { prefix: true } }),
    tx.appRoute.findFirst({
      where: { zone: "LAB", hostnameLabel: candidate },
      select: { id: true },
    }),
    tx.appRoute.findFirst({
      where: { zone: "MEMBER", namespace: candidate },
      select: { id: true },
    }),
  ]);
  return !row && !lab && !member;
}

/**
 * The member's prefix inside a transaction, created on first need (the first MEMBER route, or
 * opening the setting). The advisory lock serializes every prefix write, so two first requests
 * cannot pick the same name.
 */
export async function ensurePrefixIn(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('personal_prefix'))::text`;
  const existing = await tx.personalPrefix.findUnique({
    where: { userId },
    select: { prefix: true },
  });
  if (existing) return existing.prefix;
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { username: true },
  });
  const chosen = await defaultPrefix(user.username, (candidate) => prefixIsFree(tx, candidate));
  await tx.personalPrefix.create({ data: { prefix: chosen, userId } });
  return chosen;
}

/** The member's prefix, created on first need, in its own transaction. */
export async function ensurePrefix(db: Db, userId: string): Promise<string> {
  return db.$transaction((tx) => ensurePrefixIn(tx, userId));
}
