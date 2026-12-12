import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";
import type { Prisma } from "../generated/prisma/client.ts";
import type { Db } from "./db.ts";

type Client = Db | Prisma.TransactionClient;

/** A named budget: at most `limit` hits per subject in each window of `windowMs`. */
export type RateLimit = { name: string; limit: number; windowMs: number };

export const rateLimit = (name: string, limit: number, windowMs: number): RateLimit => ({
  name,
  limit,
  windowMs,
});

/** Long subjects are hashed so the key always fits; short ones stay readable. */
function bucketKey(rule: RateLimit, subject: string): string {
  const key = `${rule.name}:${subject}`;
  return key.length <= 200
    ? key
    : `${rule.name}:#${createHash("sha256").update(subject).digest("hex")}`;
}

/** Subjects this process saw over their limit, with the end (ms) of the window they are over in. */
type KnownOver = Map<string, number>;
const knownOver = new WeakMap<object, KnownOver>();
const KNOWN_OVER_KEYS = 10_000;

/**
 * Subjects the database already answered "over" for, per client: until that window ends every
 * further hit is over too (the count only grows), so it is answered here without a write. Only
 * outside a transaction: a hit inside one may roll back.
 */
function overCache(client: Client): KnownOver | null {
  if (!("$transaction" in client)) return null;
  let cache = knownOver.get(client);
  if (!cache) knownOver.set(client, (cache = new Map()));
  return cache;
}

/**
 * Forgets what this process knows to be over the limit, for a caller that ends windows early by
 * deleting `RateLimitBucket` rows (tests standing in for time passing).
 */
export function forgetKnownLimits(client: Client): void {
  knownOver.delete(client);
}

function remember(cache: KnownOver, key: string, until: number) {
  if (cache.size >= KNOWN_OVER_KEYS) {
    const now = Date.now();
    for (const [stale, end] of cache) if (end <= now) cache.delete(stale);
    // Still full: forget the oldest; it only costs a database hit.
    if (cache.size >= KNOWN_OVER_KEYS) cache.delete(cache.keys().next().value as string);
  }
  cache.set(key, until);
}

/**
 * Counts one hit: whether the subject is now over its limit, and when its window ends (for
 * Retry-After). A fixed window per subject in PostgreSQL, so every replica shares it: one atomic
 * upsert, no lock to take. Inside a transaction (pass `tx`) the hit rolls back with it, and the
 * bucket's row stays locked until the transaction ends.
 * A subject this process already saw over its limit is answered from memory until the window
 * ends: a flood costs one write per replica and window, and nothing it is refused changes.
 */
export async function takeHit(
  client: Client,
  rule: RateLimit,
  subject: string,
): Promise<{ over: boolean; windowEnd: Date }> {
  const key = bucketKey(rule, subject);
  const cache = overCache(client);
  const known = cache?.get(key);
  if (known !== undefined) {
    if (known > Date.now()) return { over: true, windowEnd: new Date(known) };
    cache?.delete(key);
  }
  const [row] = await client.$queryRaw<{ count: number; windowEnd: Date; waitMs?: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowEnd")
    VALUES (${key}, 1, now() + ${rule.windowMs}::int * interval '1 millisecond')
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowEnd" <= now() THEN 1
                     ELSE "RateLimitBucket"."count" + 1 END,
      "windowEnd" = CASE WHEN "RateLimitBucket"."windowEnd" <= now()
                         THEN now() + ${rule.windowMs}::int * interval '1 millisecond'
                         ELSE "RateLimitBucket"."windowEnd" END
    RETURNING "count", "windowEnd",
      FLOOR(EXTRACT(EPOCH FROM ("windowEnd" - now())) * 1000)::int AS "waitMs"`;
  const over = (row?.count ?? 0) > rule.limit;
  const windowEnd = row?.windowEnd ?? new Date(Date.now() + rule.windowMs);
  if (over && cache) {
    // The database's remaining time, measured on its clock, so the process clock cannot stretch it.
    const remainingMs =
      typeof row?.waitMs === "number" ? row.waitMs : windowEnd.getTime() - Date.now();
    if (remainingMs > 0) remember(cache, key, Date.now() + remainingMs);
  }
  return { over, windowEnd };
}

/** Counts one hit and says whether the subject is now over its limit. */
export async function overLimit(
  client: Client,
  rule: RateLimit,
  subject: string,
): Promise<boolean> {
  return (await takeHit(client, rule, subject)).over;
}

/** Hits counted in the subject's current window, without adding one. */
export async function hitsSoFar(client: Client, rule: RateLimit, subject: string): Promise<number> {
  const [row] = await client.$queryRaw<{ count: number }[]>`
    SELECT "count" FROM "RateLimitBucket"
    WHERE "key" = ${bucketKey(rule, subject)} AND "windowEnd" > now()`;
  return row?.count ?? 0;
}

/** Limiter key for a visitor: IPv6 counts per /64, which one subscriber usually holds whole. */
export function sourceKey(address: string | null): string {
  if (!address) return "direct";
  if (!isIPv6(address)) return address;
  const [head = "", tail = ""] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = address.includes("::")
    ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group || "0", 16).toString(16))
    .join(":")}::/64`;
}
