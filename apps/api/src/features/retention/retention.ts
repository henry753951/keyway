import { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { backgroundJobFailing } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/** Logs and history (audit events, ended sessions, finished background runs) are kept 30 days. */
export const HISTORY_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Short-lived artifacts (challenges, codes, OIDC tokens) are removed a day after they expire. */
const EXPIRED_GRACE_MS = DAY_MS;
/**
 * Signed gateway configurations: every route change signs one, so the newest 200 or those of
 * the last 7 days are kept, whichever is more (the newest is always among them).
 */
const KEPT_GATEWAY_VERSIONS = 200;
const KEPT_GATEWAY_VERSION_DAYS = 7;
/** Route history (變更紀錄): 180 days; the current revision of a route always stays. */
export const ROUTE_REVISION_DAYS = 180;

/**
 * Deletes go in batches so a large backlog never becomes one long statement holding locks:
 * at most `BATCH_ROWS` rows per statement and `MAX_BATCHES` statements per table per run,
 * with a short pause between them. What is left over goes in the next (hourly) runs.
 */
const BATCH_ROWS = 5_000;
const MAX_BATCHES = 20;
const BATCH_PAUSE_MS = 50;

export type RetentionLimits = { batchRows?: number; maxBatches?: number; pauseMs?: number };

/**
 * Deletes data that only records the past, so the database grows with content (users, apps,
 * routes) and not with time. Every bound is checked inside its DELETE, so concurrent
 * runs (several replicas) are harmless.
 */
export async function pruneHistory(
  db: Db,
  now = new Date(),
  limits: RetentionLimits = {},
): Promise<Record<string, number>> {
  const { batchRows = BATCH_ROWS, maxBatches = MAX_BATCHES, pauseMs = BATCH_PAUSE_MS } = limits;
  const history = new Date(now.getTime() - HISTORY_RETENTION_DAYS * DAY_MS);
  const expired = new Date(now.getTime() - EXPIRED_GRACE_MS);
  const counts: Record<string, number> = {};
  /**
   * The condition is applied twice: to pick a batch and again on the DELETE itself, so a row
   * changed between the two (another replica, a concurrent update) is never removed.
   */
  const prune = async (name: string, table: string, where: RowCondition) => {
    const from = Prisma.raw(`"${table}"`);
    let total = 0;
    for (let batch = 0; batch < maxBatches; batch++) {
      if (batch > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
      const removed = await db.$executeRaw`
        DELETE FROM ${from} AS doomed
        WHERE doomed.ctid = ANY(ARRAY(SELECT picked.ctid FROM ${from} AS picked
          WHERE ${where.withAlias("picked")} LIMIT ${batchRows}))
          AND ${where.withAlias("doomed")}`;
      total += removed;
      if (removed < batchRows) break;
    }
    counts[name] = total;
  };
  await prune("auditEvents", "AuditEvent", cond`$."createdAt" < ${history}`);
  await prune(
    "inventoryRuns",
    "InventoryRun",
    cond`$."status" IN ('succeeded', 'failed') AND $."updatedAt" < ${history}`,
  );
  await prune("automationChallenges", "AutomationChallenge", cond`$."expiresAt" < ${now}`);
  await prune("signInRequests", "SignInRequest", cond`$."createdAt" < ${history}`);
  // Ended sessions: expired, or revoked, for longer than the history window.
  await prune(
    "sessions",
    "Session",
    cond`($."expiresAt" < ${history} OR $."revokedAt" < ${history})`,
  );
  await prune("oidcArtifacts", "OidcArtifact", cond`$."expiresAt" < ${expired}`);
  await prune("passkeyChallenges", "PasskeyChallenge", cond`$."expiresAt" < ${expired}`);
  // Invite links: kept 30 days after they expired, were used or were revoked.
  await prune(
    "userInvites",
    "UserInvite",
    cond`($."expiresAt" < ${history} OR $."consumedAt" < ${history} OR $."revokedAt" < ${history})`,
  );
  // Resolved alerts only: a firing one must stay known so repeats keep quiet.
  await prune(
    "systemAlerts",
    "SystemAlert",
    cond`$."status" = 'RESOLVED' AND $."updatedAt" < ${history}`,
  );
  // API tokens ended (revoked or expired) more than the history window ago.
  await prune(
    "apiTokens",
    "ApiToken",
    cond`($."expiresAt" < ${history} OR $."revokedAt" < ${history})`,
  );
  await prune("emailChanges", "EmailChange", cond`$."expiresAt" < ${expired}`);
  await prune("emailChallenges", "EmailChallenge", cond`$."expiresAt" < ${expired}`);
  await prune("mfaChallenges", "MfaChallenge", cond`$."expiresAt" < ${expired}`);
  await prune("oauthStates", "OAuthState", cond`$."expiresAt" < ${expired}`);
  await prune("rateLimitBuckets", "RateLimitBucket", cond`$."windowEnd" < ${expired}`);
  // Sign-in blocks that ended more than the history window ago (the audit log keeps them).
  await prune("signInBlocks", "SignInBlock", cond`$."expiresAt" < ${history}`);
  await prune("gatewayCodes", "GatewayCode", cond`$."expiresAt" < ${expired}`);
  await prune("gatewaySessions", "GatewaySession", cond`$."expiresAt" < ${expired}`);
  // The inbox keeps 30 days; deliveries and action tokens go with their notification.
  await prune("notifications", "Notification", cond`$."createdAt" < ${history}`);
  await prune(
    "notificationActionTokens",
    "NotificationActionToken",
    cond`$."expiresAt" < ${expired}`,
  );
  const keepFrom = await db.gatewayConfigVersion.findFirst({
    orderBy: { version: "desc" },
    skip: KEPT_GATEWAY_VERSIONS - 1,
    select: { version: true },
  });
  if (keepFrom) {
    const versionsBefore = new Date(now.getTime() - KEPT_GATEWAY_VERSION_DAYS * DAY_MS);
    await prune(
      "gatewayConfigVersions",
      "GatewayConfigVersion",
      cond`$."version" < ${keepFrom.version} AND $."createdAt" < ${versionsBefore}`,
    );
  } else counts.gatewayConfigVersions = 0;
  const revisionsBefore = new Date(now.getTime() - ROUTE_REVISION_DAYS * DAY_MS);
  await prune(
    "routeRevisions",
    "AppRouteRevision",
    cond`$."createdAt" < ${revisionsBefore} AND EXISTS (SELECT 1 FROM "AppRoute" AS route
      WHERE route."id" = $."routeId" AND $."revision" < route."revision")`,
  );
  return counts;
}

/**
 * A row condition written with `$` for the row's alias, so the same condition can select a
 * batch and guard the DELETE. Values stay bound parameters; `$` only ever names an alias.
 */
type RowCondition = { withAlias(alias: string): Prisma.Sql };
type SqlValue = Parameters<typeof Prisma.sql>[1];

function cond(strings: TemplateStringsArray, ...values: SqlValue[]): RowCondition {
  return {
    withAlias(alias: string) {
      const parts = strings.map((part) => part.replaceAll("$.", `${alias}.`));
      return Prisma.sql(parts, ...values);
    },
  };
}

/** Consecutive failed passes after which administrators are told (once a day). */
const ALERT_AFTER_FAILURES = 3;

/** Runs the pruning shortly after start, then hourly. */
export function startRetention(db: Db, coordination?: JobCoordination): ScheduledJob {
  let failures = 0;
  return every(
    "Keyway retention",
    60 * 60 * 1000,
    async () => {
      let counts: Record<string, number>;
      try {
        counts = await pruneHistory(db);
        failures = 0;
      } catch (error) {
        failures++;
        if (failures >= ALERT_AFTER_FAILURES)
          await notify(db, backgroundJobFailing, {
            recipients: await adminRecipients(db),
            subject: { type: "job", id: "retention" },
            data: { job: "retention" },
            dedupeKey: `system.background_job_failing:retention:${new Date().toISOString().slice(0, 10)}`,
          }).catch(() => undefined);
        throw error;
      }
      const removed = Object.entries(counts).filter(([, count]) => count > 0);
      if (removed.length)
        process.stdout.write(
          `Keyway retention removed ${removed.map(([name, count]) => `${count} ${name}`).join(", ")}.\n`,
        );
    },
    { initialDelayMs: 30_000, ...exclusive(coordination) },
  );
}
