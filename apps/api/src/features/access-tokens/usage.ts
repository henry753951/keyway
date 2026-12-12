import type { Db } from "../../lib/db.ts";

export type TokenUsage = { tokenId: string; count: number; lastUsedAt: number };

/**
 * Adds counted uses to tokens in one statement. Several items for one token are summed, and
 * `lastUsedAt` only moves forward, so late or out-of-order reports (another replica, a
 * gateway agent) never make a token look idle longer than it is. Unknown ids are ignored.
 */
export async function recordTokenUsage(db: Db, items: readonly TokenUsage[]): Promise<number> {
  const merged = new Map<string, { count: number; lastUsedAt: number }>();
  for (const item of items) {
    const known = merged.get(item.tokenId);
    merged.set(item.tokenId, {
      count: (known?.count ?? 0) + item.count,
      lastUsedAt: Math.max(known?.lastUsedAt ?? 0, item.lastUsedAt),
    });
  }
  if (!merged.size) return 0;
  const rows = [...merged];
  return db.$executeRaw`
    UPDATE "AccessToken" AS token
    SET "useCount" = token."useCount" + used.count,
      "lastUsedAt" = GREATEST(token."lastUsedAt", used.at)
    FROM unnest(
      ${rows.map(([tokenId]) => tokenId)}::uuid[],
      ${rows.map(([, entry]) => entry.count)}::bigint[],
      ${rows.map(([, entry]) => new Date(entry.lastUsedAt).toISOString())}::timestamp(3)[]
    ) AS used(token_id, count, at)
    WHERE token."id" = used.token_id`;
}
