import { reconcileLinked } from "./linked.ts";
import { createHash, randomUUID } from "node:crypto";
import type { NasAccount, NasTier, User } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  every,
  exclusiveOnTopic,
  type JobCoordination,
  type ScheduledJob,
} from "../../lib/schedule.ts";
import { applyNasAccount, nasUsername, recoverNasAccount, renameNasAccount } from "./accounts.ts";
import { nasConfigured, NasError, withDsm, type DsmSession, type NasConfig } from "./dsm.ts";
import { nasRuntime } from "./settings.ts";
import { clearNasVault } from "./vault.ts";
import { nasDisabled, nasEnabled, nasSyncError } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/** Administrators hear about an account only once it has failed this many times in a row. */
const ALERT_AFTER_ATTEMPTS = 3;

/*
 * NAS reconciliation keeps one DSM account per opted-in Keyway user in the state an admin
 * assigned. Each pass decides from durable state alone (planNasWork), claims the account with
 * a short lease, talks to DSM outside any database transaction, then commits the outcome only
 * if it still holds the lease. Nothing here is driven by User.updatedAt: signing in or editing
 * a profile changes nothing in DSM.
 */

const POLL_MS = 15_000;
/** The jobs-channel topic that NAS triggers and NasConnection changes notify (see the migration). */
const NAS_TOPIC = "nas";
/** Longer than the worst DSM sequence (each request times out after 10s). */
const LEASE_MS = 3 * 60_000;
/** Drift (an account edited by hand in DSM) is corrected within this period. */
const VERIFY_MS = 6 * 60 * 60_000;
/** Back-off after consecutive failures of the same desired state. */
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

type NasUser = Pick<
  User,
  "id" | "username" | "email" | "status" | "nasTier" | "nasAccessUpdatedAt"
>;
export type NasDesired = { enabled: boolean; tier: NasTier; username: string; email: string };
/** apply: DSM must change (shown as APPLYING); refresh: re-check or update the email only. */
export type NasWork = "none" | "apply" | "refresh";

export function nasDesired(config: Config, user: NasUser, account: NasAccount): NasDesired {
  const enabled = user.status === "ACTIVE" && user.nasTier !== null;
  return {
    enabled,
    tier: user.nasTier ?? account.tier,
    username:
      enabled && !account.linkedFingerprint
        ? nasUsername(config, user.id, user.username, account.username)
        : account.username,
    email: user.email,
  };
}

export const nasDesiredKey = (desired: NasDesired) =>
  createHash("sha256").update(JSON.stringify(desired)).digest("base64url").slice(0, 22);

/** What a pass must do for this account now; pure, so every rule is unit-testable. */
export function planNasWork(account: NasAccount, desired: NasDesired, now: Date): NasWork {
  if (account.leaseUntil && account.leaseUntil > now) return "none";
  const changed = account.attemptedKey !== nasDesiredKey(desired);
  if (!changed && account.nextAttemptAt && account.nextAttemptAt > now) return "none";
  if (!desired.enabled)
    return account.linkedFingerprint &&
      account.status === "DISABLED" &&
      (!account.verifiedAt || now.getTime() - account.verifiedAt.getTime() >= VERIFY_MS)
      ? "refresh"
      : account.status === "DISABLED" && account.errorCode === null
        ? "none"
        : "apply";
  if (
    account.status !== "ACTIVE" ||
    account.nasUid === null ||
    account.tier !== desired.tier ||
    account.username !== desired.username
  )
    return "apply";
  if (
    account.appliedEmail !== desired.email ||
    !account.verifiedAt ||
    now.getTime() - account.verifiedAt.getTime() >= VERIFY_MS
  )
    return "refresh";
  return "none";
}

/** The last verified DSM identity, and whether DSM was changed, kept even when a step fails. */
type Progress = { username: string; nasUid: number | null; disrupted: boolean };
type Claim = {
  account: NasAccount;
  /** The status before this claim, to tell a first enable or a revocation from a re-check. */
  previousStatus: NasAccount["status"];
  desired: NasDesired;
  work: Exclude<NasWork, "none">;
  token: string;
};

/** Reserve the account row (first time only) and take the lease; short and DSM-free. */
async function claim(db: Db, config: Config, userId: string): Promise<Claim | null> {
  return db.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0)) AS locked`;
    if (!lock?.locked) return null;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.nasAccessUpdatedAt) return null;
    let account = await tx.nasAccount.findUnique({ where: { userId } });
    if (account?.linkedFingerprint && user.status === "PENDING" && user.nasTier !== null)
      return null;
    if (!account) {
      // Committed before any DSM create, so a create that outlives a crash stays owned.
      if (user.status !== "ACTIVE" || user.nasTier === null) return null;
      account = await tx.nasAccount.create({
        data: { userId, username: nasUsername(config, userId, user.username), tier: user.nasTier },
      });
    }
    const now = new Date();
    const desired = nasDesired(config, user, account);
    const work = planNasWork(account, desired, now);
    if (work === "none") return null;
    const token = randomUUID();
    const previousStatus = account.status;
    account = await tx.nasAccount.update({
      where: { userId },
      data: {
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        ...(work === "apply"
          ? { status: "APPLYING", version: { increment: 1 }, tier: desired.tier }
          : {}),
      },
    });
    return { account, previousStatus, desired, work, token };
  });
}

/** Every DSM step for one account; `progress` keeps the last verified identity on failure. */
async function applyToDsm(
  config: Config,
  session: DsmSession,
  { account, desired }: Claim,
  progress: Progress,
) {
  if (account.linkedFingerprint)
    return reconcileLinked(config, session, account, desired.enabled, desired.email);
  const recovered = await recoverNasAccount(config, session, account);
  Object.assign(progress, { username: recovered.username, nasUid: recovered.nasUid });
  const target = await renameNasAccount(
    config,
    session,
    recovered,
    desired.enabled ? desired.username : recovered.username,
  );
  if (target.username !== recovered.username) progress.disrupted = true;
  progress.username = target.username;
  progress.nasUid = await applyNasAccount(
    config,
    session,
    target,
    desired.email,
    desired.enabled,
    () => (progress.disrupted = true),
  );
}

/** Record the outcome if the lease is still ours; a lost lease means another pass took over. */
async function commit(
  db: Db,
  { account, previousStatus, desired, work, token }: Claim,
  progress: Progress,
  errorCode: string | null,
) {
  await db.$transaction(async (tx) => {
    const now = new Date();
    const identity = { username: progress.username, nasUid: progress.nasUid };
    const lease = { leaseToken: null, leaseUntil: null, attemptedKey: nasDesiredKey(desired) };
    // Revoking a NAS account that was never created is already done.
    const settled =
      errorCode === null ||
      (!desired.enabled && account.nasUid === null && errorCode === "nas_account_missing");
    const attempts = account.attempts + 1;
    const data = settled
      ? {
          ...identity,
          ...lease,
          status: desired.enabled ? ("ACTIVE" as const) : ("DISABLED" as const),
          errorCode: null,
          appliedEmail: desired.enabled ? desired.email : account.appliedEmail,
          verifiedAt: now,
          attempts: 0,
          nextAttemptAt: null,
        }
      : {
          ...identity,
          ...lease,
          // A routine re-check that failed before changing DSM leaves a usable account usable.
          ...(account.linkedFingerprint || work === "apply" || progress.disrupted
            ? { status: "ERROR" as const, errorCode }
            : {}),
          attempts,
          nextAttemptAt: new Date(
            now.getTime() + RETRY_MS[Math.min(attempts, RETRY_MS.length) - 1]!,
          ),
        };
    const written = await tx.nasAccount.updateMany({
      where: { userId: account.userId, leaseToken: token },
      data,
    });
    if (written.count !== 1) return;
    if (settled && !desired.enabled) await clearNasVault(tx, account.userId);
    const subject = { type: "nas_account", id: account.userId };
    if (settled && desired.enabled && work === "apply" && previousStatus !== "ACTIVE")
      await notify(tx, nasEnabled, {
        recipients: [account.userId],
        subject,
        data: { username: progress.username },
        dedupeKey: `account.nas_enabled:${account.userId}:${account.version}`,
      });
    if (settled && !desired.enabled && account.nasUid !== null && previousStatus !== "DISABLED")
      await notify(tx, nasDisabled, {
        recipients: [account.userId],
        subject,
        data: { username: progress.username },
        dedupeKey: `account.nas_disabled:${account.userId}:${account.version}`,
      });
    if (!settled && attempts >= ALERT_AFTER_ATTEMPTS && errorCode)
      await notify(tx, nasSyncError, {
        recipients: await adminRecipients(tx),
        subject,
        data: { username: progress.username, errorCode },
        // Once per account and desired state; a new assignment that fails is reported again.
        dedupeKey: `system.nas_sync_error:${account.userId}:${nasDesiredKey(desired)}`,
      });
    if (work === "apply" || !settled)
      await tx.auditEvent.create({
        data: {
          actorId: account.userId,
          action: "nas.sync",
          targetType: "user",
          targetId: account.userId,
          outcome: settled ? "success" : "failed",
          detail: { tier: desired.tier, enabled: desired.enabled, work, errorCode },
        },
      });
  });
}

/** One DSM sign-in shared by every account a pass touches, and none when nothing is due. */
function lazyDsm(config: Config) {
  let release = () => {};
  let closed: Promise<void> | undefined;
  let session: Promise<DsmSession> | undefined;
  return {
    open() {
      session ??= new Promise<DsmSession>((resolve, reject) => {
        const held = new Promise<void>((done) => (release = done));
        closed = withDsm(config, async (sid) => {
          resolve(sid);
          await held;
        }).catch(reject);
      });
      return session;
    },
    async close() {
      release();
      await closed;
    },
  };
}

/** Read the user's current desired state; null once they no longer opt in at all. */
async function currentDesired(db: Db, config: Config, account: NasAccount) {
  const user = await db.user.findUnique({ where: { id: account.userId } });
  if (account.linkedFingerprint && user?.status === "PENDING" && user.nasTier !== null) return null;
  return user?.nasAccessUpdatedAt ? nasDesired(config, user, account) : null;
}

/** Reconcile one account with the NAS settings in effect now (env or the saved connection). */
export async function reconcileNasUser(
  db: Db,
  config: Config,
  userId: string,
  dsm?: () => Promise<DsmSession>,
) {
  await reconcileWith(db, await nasRuntime(db, config), userId, dsm);
}

/** One account, under the given settings; `dsm` lets a pass share its DSM sign-in. */
async function reconcileWith(
  db: Db,
  config: NasConfig,
  userId: string,
  dsm?: () => Promise<DsmSession>,
) {
  if (!config.NAS_SYNC_ENABLED || !nasConfigured(config)) return;
  const own = dsm ? undefined : lazyDsm(config);
  try {
    // An admin change that lands while DSM is being updated is applied in the next round,
    // so a revocation never waits for the next poll.
    for (let round = 0; round < 3; round++) {
      const claimed = await claim(db, config, userId);
      if (!claimed) return;
      // The claim may have waited on a busy DSM session: act on the latest assignment.
      const fresh = await currentDesired(db, config, claimed.account);
      if (!fresh && claimed.account.linkedFingerprint) {
        await db.nasAccount.updateMany({
          where: { userId, leaseToken: claimed.token },
          data: { leaseToken: null, leaseUntil: null, status: claimed.previousStatus },
        });
        return;
      }
      if (fresh && nasDesiredKey(fresh) !== nasDesiredKey(claimed.desired))
        Object.assign(claimed, { desired: fresh, work: "apply" });
      await settle(db, config, claimed, dsm ?? own!.open);
      const latest = await currentDesired(db, config, claimed.account);
      if (!latest || nasDesiredKey(latest) === nasDesiredKey(claimed.desired)) return;
    }
  } finally {
    await own?.close();
  }
}

async function settle(db: Db, config: Config, claimed: Claim, dsm: () => Promise<DsmSession>) {
  const progress: Progress = {
    username: claimed.account.username,
    nasUid: claimed.account.nasUid,
    disrupted: false,
  };
  let errorCode: string | null = null;
  try {
    await applyToDsm(config, await dsm(), claimed, progress);
  } catch (error) {
    errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
  }
  try {
    await commit(db, claimed, progress, errorCode);
  } catch (error) {
    // Free the account for the next pass now rather than when the lease expires; the DSM
    // work is idempotent and found again by ownership.
    await db.nasAccount
      .updateMany({
        where: { userId: claimed.account.userId, leaseToken: claimed.token },
        data: { leaseToken: null, leaseUntil: null },
      })
      .catch(() => {});
    throw error;
  }
}

/** Reconcile every opted-in account; returns after one full pass. */
export async function reconcileAllNasUsers(db: Db, env: Config) {
  const config = await nasRuntime(db, env);
  if (!config.NAS_SYNC_ENABLED || !nasConfigured(config)) return;
  const dsm = lazyDsm(config);
  try {
    let cursor: string | undefined;
    do {
      const users = await db.user.findMany({
        where: { nasAccessUpdatedAt: { not: null } },
        orderBy: { id: "asc" },
        take: 50,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true },
      });
      for (const { id } of users) await reconcileWith(db, config, id, dsm.open);
      cursor = users.length === 50 ? users.at(-1)!.id : undefined;
    } while (cursor);
  } finally {
    await dsm.close();
  }
}

let job: ScheduledJob | undefined;

/** Run a pass soon, e.g. right after an admin changes someone's NAS access. */
export function requestNasSync() {
  job?.wake();
}

/**
 * Starts the reconciliation job. It always runs: the connection may be saved from the admin web
 * after start, and each pass checks whether sync is on (a pass that finds it off does nothing).
 */
export function startNasSync(db: Db, config: Config, coordination?: JobCoordination): ScheduledJob {
  job = every(
    "NAS reconciliation",
    POLL_MS,
    () => reconcileAllNasUsers(db, config),
    exclusiveOnTopic(coordination, NAS_TOPIC, POLL_MS),
  );
  return job;
}
