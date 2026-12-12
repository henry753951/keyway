import type { Db } from "../../lib/db.ts";

/**
 * "Last opened" times, collected in this process and written together, so opening apps does
 * not cost one write per click. The newest time per (person, app) wins; a flush never moves a
 * stored time backwards, so replicas flushing in any order agree.
 */
const pending = new Map<string, { userId: string; applicationId: string; at: number }>();

export function recordOpened(userId: string, applicationId: string, at = Date.now()) {
  const key = `${userId}:${applicationId}`;
  const known = pending.get(key);
  if (!known || known.at < at) pending.set(key, { userId, applicationId, at });
}

/**
 * Writes the collected times in one statement: all of them, or only one person's (their own
 * list then shows what they just opened). Entries whose person or app is gone are dropped.
 */
export async function flushOpened(db: Db, onlyUserId?: string): Promise<void> {
  const taken = [...pending].filter(([, entry]) => !onlyUserId || entry.userId === onlyUserId);
  if (!taken.length) return;
  for (const [key] of taken) pending.delete(key);
  const entries = taken.map(([, entry]) => entry);
  try {
    await db.$executeRaw`
      INSERT INTO "ApplicationPreference" ("userId", "applicationId", "lastOpenedAt")
      SELECT opened.user_id, opened.application_id, opened.at
      FROM unnest(
        ${entries.map((entry) => entry.userId)}::uuid[],
        ${entries.map((entry) => entry.applicationId)}::uuid[],
        ${entries.map((entry) => new Date(entry.at).toISOString())}::timestamp(3)[]
      ) AS opened(user_id, application_id, at)
      WHERE EXISTS (SELECT 1 FROM "User" WHERE "id" = opened.user_id)
        AND EXISTS (SELECT 1 FROM "Application" WHERE "id" = opened.application_id)
      ON CONFLICT ("userId", "applicationId") DO UPDATE
      SET "lastOpenedAt" = GREATEST("ApplicationPreference"."lastOpenedAt", EXCLUDED."lastOpenedAt")`;
  } catch (error) {
    // Kept for the next flush (unless a newer open replaced it meanwhile).
    for (const entry of entries) recordOpened(entry.userId, entry.applicationId, entry.at);
    throw error;
  }
}
