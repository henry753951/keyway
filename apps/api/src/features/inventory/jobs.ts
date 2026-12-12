import { randomUUID } from "node:crypto";
import type { InventoryConfig as Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import type { Provider } from "./contracts.ts";
import { syncGithubMembership } from "./github-membership.ts";
import { inventoryFailed } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import {
  collectInventory,
  inventoryConfigured,
  inventoryTarget,
  InventoryError,
} from "./providers.ts";

export async function enqueueInventory(
  db: Db,
  config: Config,
  provider: Provider,
  actorId?: string,
) {
  if (!inventoryConfigured(config, provider)) return { status: "not_configured" as const };
  const target = inventoryTarget(config, provider)!;
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`keyway.inventory.${provider}`}, 0))::text`;
    const source = await tx.inventorySource.upsert({
      where: { provider },
      create: { provider, target },
      update: {},
    });
    const now = new Date();
    const active = await tx.inventoryRun.findFirst({
      where: { provider, status: { in: ["queued", "running"] } },
    });
    // A failed run waiting out its backoff does not hold back an administrator's refresh.
    const backoff =
      actorId && active?.status === "queued" && active.attempts > 0 && active.availableAt > now
        ? active
        : null;
    if (active && !backoff) return { status: "queued" as const, id: active.id };
    if (source.target !== target) return { status: "account_mismatch" as const };
    if (actorId) {
      // A manual refresh ignores the schedule (nextAttemptAt is the next automatic run), but
      // waits a minute after the previous run or attempt and honours a provider's rate limit.
      const last = await tx.inventoryRun.findFirst({
        where: { provider },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true, errorCode: true },
      });
      const minuteAgo = new Date(now.getTime() - 60_000);
      if ((last && last.createdAt > minuteAgo) || (backoff && backoff.updatedAt > minuteAgo))
        return { status: "cooldown" as const };
      const limited = [last?.errorCode, backoff?.errorCode].includes("rate_limited");
      if (limited && source.nextAttemptAt > now) return { status: "provider_cooldown" as const };
    } else if (source.nextAttemptAt > now) return { status: "cooldown" as const };
    if (backoff && actorId) {
      // The same run becomes available now; its attempt limit still bounds the retries.
      await tx.inventoryRun.updateMany({
        where: { id: backoff.id, status: "queued" },
        data: { availableAt: new Date(0) },
      });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "inventory.refresh",
          targetType: "inventory-source",
          targetId: provider,
          outcome: "queued",
          detail: { runId: backoff.id, retry: true },
        },
      });
      return { status: "queued" as const, id: backoff.id };
    }
    // Initial work is immediately eligible; retries alone use a future availability.
    // Avoid precision/clock differences between a DB default timestamp and claim NOW().
    const run = await tx.inventoryRun.create({
      data: { provider, target, availableAt: new Date(0) },
    });
    if (!actorId)
      await tx.inventorySource.update({
        where: { provider },
        data: { nextAttemptAt: new Date(Date.now() + 60_000) },
      });
    if (actorId)
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "inventory.refresh",
          targetType: "inventory-source",
          targetId: provider,
          outcome: "queued",
          detail: { runId: run.id },
        },
      });
    return { status: "queued" as const, id: run.id };
  });
}

const RETRY_BACKOFF_SECONDS = [60, 300, 900] as const;

/**
 * Wait before retrying after failed attempt `attempt` (1-based): 1, 5, then 15 minutes, never
 * longer than one sync interval. A provider's rate-limit reset is always honoured; other
 * failures carry only a default retryAfter, which is not a provider signal.
 */
export function retryDelaySeconds(
  attempt: number,
  intervalMinutes: number,
  failure: InventoryError,
): number {
  const index = Math.min(Math.max(attempt, 1), RETRY_BACKOFF_SECONDS.length) - 1;
  const step = RETRY_BACKOFF_SECONDS[index] ?? 900;
  const backoff = intervalMinutes > 0 ? Math.min(step, intervalMinutes * 60) : step;
  return failure.code === "rate_limited" ? Math.max(backoff, failure.retryAfter) : backoff;
}

/** Leases survive worker restarts; only the current lease can publish a complete snapshot. */
export async function processInventory(
  db: Db,
  config: Config,
  signal: AbortSignal,
  collect = collectInventory,
): Promise<boolean> {
  const leaseId = randomUUID();
  const [run] = await db.$queryRaw<
    { id: string; provider: Provider; target: string; attempts: number }[]
  >`
    UPDATE "InventoryRun" SET "status" = 'running', "leaseId" = ${leaseId}::uuid,
      "leaseUntil" = NOW() + INTERVAL '2 minutes', "attempts" = "attempts" + 1, "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id" FROM "InventoryRun" WHERE "availableAt" <= NOW() AND "attempts" < 3
        AND ("status" = 'queued' OR ("status" = 'running' AND "leaseUntil" < NOW()))
      ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING "id", "provider", "target", "attempts"
  `;
  if (!run) return false;
  try {
    if (run.target !== inventoryTarget(config, run.provider))
      throw new InventoryError("account_mismatch", 900);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
    const snapshot =
      run.provider === "github" && config.SYNC_GITHUB_MEMBERSHIP_ENABLED
        ? await syncGithubMembership(db, config, deadline, async () =>
            Boolean(
              await db.inventoryRun.findFirst({
                where: {
                  id: run.id,
                  leaseId,
                  status: "running",
                  leaseUntil: { gt: new Date(Date.now() + 20_000) },
                },
                select: { id: true },
              }),
            ),
          )
        : await collect(config, run.provider, deadline);
    const summary = `${snapshot.members.length} members${snapshot.membership ? `; ${snapshot.membership.invited} invited, ${snapshot.membership.addedTeams} team grants, ${snapshot.membership.removed} removed, ${snapshot.membership.reviews} need review` : ""}`;
    await db.$transaction(async (tx) => {
      const owned = await tx.inventoryRun.updateMany({
        where: { id: run.id, leaseId, status: "running", leaseUntil: { gt: new Date() } },
        data: { status: "succeeded", summary, errorCode: null, leaseId: null, leaseUntil: null },
      });
      if (owned.count === 0) return;
      await tx.inventorySource.update({
        where: { provider: run.provider },
        data: {
          snapshot,
          observedAt: new Date(),
          nextAttemptAt: new Date(
            Date.now() + Math.max(config.SYNC_INTERVAL_MINUTES * 60, 60) * 1000,
          ),
        },
      });
    });
  } catch (error) {
    const failure =
      error instanceof InventoryError ? error : new InventoryError("provider_unavailable");
    const retry =
      run.attempts < 3 && ["rate_limited", "provider_unavailable"].includes(failure.code);
    const next = new Date(
      Date.now() +
        (retry
          ? retryDelaySeconds(run.attempts, config.SYNC_INTERVAL_MINUTES, failure)
          : Math.max(failure.retryAfter, config.SYNC_INTERVAL_MINUTES * 60, 60)) *
          1000,
    );
    await db.$transaction(async (tx) => {
      const owned = await tx.inventoryRun.updateMany({
        where: { id: run.id, leaseId, status: "running" },
        data: {
          status: retry ? "queued" : "failed",
          availableAt: next,
          errorCode: failure.code,
          leaseId: null,
          leaseUntil: null,
        },
      });
      if (!owned.count) return;
      await tx.inventorySource.update({
        where: { provider: run.provider },
        data: { nextAttemptAt: next },
      });
      // Retries exhausted (or not retryable): the administrators hear about this run once.
      if (!retry)
        await notify(tx, inventoryFailed, {
          recipients: await adminRecipients(tx),
          subject: { type: "inventory_run", id: run.id },
          data: { provider: run.provider, errorCode: failure.code },
          dedupeKey: `system.inventory_failed:${run.id}`,
        });
    });
  }
  return true;
}

export async function inventoryTick(db: Db, config: Config, signal: AbortSignal): Promise<void> {
  await db.inventoryRun.updateMany({
    where: { status: "running", attempts: { gte: 3 }, leaseUntil: { lt: new Date() } },
    data: { status: "failed", errorCode: "lease_expired", leaseId: null, leaseUntil: null },
  });
  if (config.SYNC_INTERVAL_MINUTES > 0) {
    for (const provider of ["github"] as const) await enqueueInventory(db, config, provider);
  }
  await processInventory(db, config, signal);
}
