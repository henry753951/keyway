import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { accessTokenExpiring, apiTokenExpiring } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

/** Tokens are announced once, this long before they expire. */
export const EXPIRY_NOTICE_MS = 7 * 24 * 60 * 60_000;

/**
 * Tells the owner of a personal route access token or an API token, or the creator of a service
 * token, that it expires within a week. Once per token and expiry: a token whose expiry changes is announced again.
 */
export async function noticeExpiringTokens(db: Db, now = new Date()): Promise<number> {
  const tokens = await db.accessToken.findMany({
    where: {
      revokedAt: null,
      expiresAt: { gt: now, lte: new Date(now.getTime() + EXPIRY_NOTICE_MS) },
    },
    select: { id: true, name: true, kind: true, ownerId: true, createdById: true, expiresAt: true },
    take: 500,
  });
  let sent = 0;
  for (const token of tokens) {
    const recipient = token.kind === "PERSONAL" ? token.ownerId : token.createdById;
    if (!recipient || !token.expiresAt) continue;
    sent += await notify(db, accessTokenExpiring, {
      recipients: [recipient],
      subject: { type: "access_token", id: token.id },
      data: { name: token.name, kind: token.kind, expiresAt: token.expiresAt.toISOString() },
      dedupeKey: `security.access_token_expiring:${token.id}:${token.expiresAt.getTime()}`,
    });
  }
  const apiTokens = await db.apiToken.findMany({
    where: {
      revokedAt: null,
      expiresAt: { gt: now, lte: new Date(now.getTime() + EXPIRY_NOTICE_MS) },
    },
    select: { id: true, name: true, userId: true, expiresAt: true },
    take: 500,
  });
  for (const token of apiTokens)
    sent += await notify(db, apiTokenExpiring, {
      recipients: [token.userId],
      subject: { type: "api_token", id: token.id },
      data: { name: token.name, expiresAt: token.expiresAt.toISOString() },
      dedupeKey: `security.api_token_expiring:${token.id}:${token.expiresAt.getTime()}`,
    });
  return sent;
}

export function startAccessTokenExpiryNotices(
  db: Db,
  coordination?: JobCoordination,
): ScheduledJob {
  return every(
    "Access token expiry notices",
    60 * 60_000,
    async () => {
      await noticeExpiringTokens(db);
    },
    { initialDelayMs: 60_000, ...exclusive(coordination) },
  );
}
