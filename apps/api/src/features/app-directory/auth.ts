import type { Context } from "hono";
import type { Db } from "../../lib/db.ts";
import { digestHex, TOKEN_PREFIX } from "../app-routes/gateway-access.ts";
import { DEFAULT_DIRECTORY_RATE } from "../access-tokens/tokens.ts";
import { recordTokenUsage } from "../access-tokens/usage.ts";

/**
 * Who calls the app directory API: a SERVICE token with the DIRECTORY scope, bound to exactly
 * one route. Deliberately not `authenticateRequest`, so personal tokens never match.
 * Every failure is the same 401.
 */

export type AppCaller = {
  tokenId: string;
  routeId: string;
  scopes: string[];
  rate: number;
  rotatedAt: Date | null;
  previousValidUntil: Date | null;
};

export async function authenticateAppToken(db: Db, c: Context): Promise<AppCaller | null> {
  const header = c.req.header("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const value = header.slice(7).trim();
  if (!value.startsWith(TOKEN_PREFIX) || value.length > 200) return null;
  const hash = digestHex(value);
  const now = new Date();
  const token = await db.accessToken.findFirst({
    where: {
      OR: [{ tokenHash: hash }, { previousHash: hash, previousValidUntil: { gt: now } }],
      kind: "SERVICE",
      revokedAt: null,
      scopes: { has: "DIRECTORY" },
    },
    select: {
      id: true,
      expiresAt: true,
      scopes: true,
      directoryRateLimit: true,
      rotatedAt: true,
      previousHash: true,
      previousValidUntil: true,
      routes: { select: { routeId: true } },
    },
  });
  if (!token || (token.expiresAt && token.expiresAt <= now) || token.routes.length !== 1)
    return null;
  return {
    tokenId: token.id,
    routeId: token.routes[0]!.routeId,
    scopes: [...token.scopes].sort(),
    rate: token.directoryRateLimit ?? DEFAULT_DIRECTORY_RATE,
    rotatedAt: token.rotatedAt,
    previousValidUntil: token.previousHash ? token.previousValidUntil : null,
  };
}

/**
 * Requests per minute per token, in this process (with N replicas the bound is N times this;
 * documented). Usage is counted here too and written once a minute.
 */
export class DirectoryMeter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  readonly usage = new Map<string, { requests: number; lookups: number; lastUsedAt: number }>();
  /** Seconds to wait, or 0 when the request may go ahead. */
  take(tokenId: string, limit: number, now = Date.now()): number {
    const window = this.windows.get(tokenId);
    if (!window || now - window.start >= 60_000) {
      if (this.windows.size > 10_000)
        for (const [id, entry] of this.windows)
          if (now - entry.start >= 60_000) this.windows.delete(id);
      this.windows.set(tokenId, { start: now, count: 1 });
      return 0;
    }
    if (window.count >= limit) return Math.max(1, Math.ceil((window.start + 60_000 - now) / 1000));
    window.count += 1;
    return 0;
  }
  count(tokenId: string, lookups: number, now = Date.now()) {
    const entry = this.usage.get(tokenId) ?? { requests: 0, lookups: 0, lastUsedAt: 0 };
    entry.requests += 1;
    entry.lookups += lookups;
    entry.lastUsedAt = now;
    this.usage.set(tokenId, entry);
  }
  /**
   * Writes and clears the counted usage: one statement for the tokens' use counts and last-use
   * times, one for the audit events (one per token). A failed write keeps the counts.
   */
  async flush(db: Db) {
    const entries = [...this.usage];
    if (!entries.length) return;
    this.usage.clear();
    try {
      await recordTokenUsage(
        db,
        entries.map(([tokenId, entry]) => ({
          tokenId,
          count: entry.requests,
          lastUsedAt: entry.lastUsedAt,
        })),
      );
    } catch (error) {
      for (const [tokenId, entry] of entries) {
        const current = this.usage.get(tokenId);
        this.usage.set(tokenId, {
          requests: entry.requests + (current?.requests ?? 0),
          lookups: entry.lookups + (current?.lookups ?? 0),
          lastUsedAt: Math.max(entry.lastUsedAt, current?.lastUsedAt ?? 0),
        });
      }
      throw error;
    }
    await db.auditEvent.createMany({
      data: entries.map(([tokenId, entry]) => ({
        action: "app_directory.usage",
        targetType: "access_token",
        targetId: tokenId,
        outcome: "success",
        detail: { requests: entry.requests, lookups: entry.lookups },
      })),
    });
  }
}
