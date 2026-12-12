import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  compileInTx,
  ConfigInvalidError,
  latestVersion,
  type Compiled,
} from "./config-compiler.ts";

/**
 * Coalesced compiles. A change commits its rows plus one GatewayConfigChange and holds no global
 * lock. After the commit, whoever takes the `gateway_config` advisory lock (any replica; the
 * others wait for it) compiles once for every change committed so far and stamps those changes
 * with the version that contains them, so a burst of changes signs a few versions instead of one
 * each, and each change's receipt still names the version that applies it.
 *
 * The compile reads its changes first and the routes after (read committed: each statement sees
 * every earlier commit), so a stamped change is always in the version it is stamped with; one
 * that commits between the two reads is in it too and gets stamped by the next pass.
 */

/** Changes kept after they were compiled (receipts are read right after the change). */
const KEEP_COMPILED_MS = 60 * 60_000;
/** How long a change's answer waits for the compile that contains it. */
export const SETTLE_WAIT_MS = 5_000;
/** At most this many changes are stamped by one pass; the rest go with the next. */
const CLAIM_LIMIT = 5_000;

/** Records a change that the next compile must include; returns its sequence. */
export async function recordChange(tx: Prisma.TransactionClient): Promise<number> {
  const row = await tx.gatewayConfigChange.create({ data: {}, select: { id: true } });
  return Number(row.id);
}

/** A compile pass: what it signed and the changes it stamped. */
export type Pass = Compiled & { claimed: readonly number[] };

/**
 * One compile when the lock is free ("busy" while another compile holds it): signs the desired
 * configuration and stamps every committed, uncompiled change. Throws ConfigInvalidError for a
 * gateway-wide problem; the changes then stay uncompiled for the next pass.
 */
export async function compilePass(
  db: Db,
  config: Config,
  options: { actorId?: string | null } = {},
): Promise<Pass | "busy"> {
  return db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('gateway_config')) AS "locked"`;
      if (!lock?.locked) return "busy" as const;
      // Read before the routes: every change listed here is committed, so the compile sees it.
      const waiting = await tx.gatewayConfigChange.findMany({
        where: { compiledAt: null },
        orderBy: { id: "asc" },
        select: { id: true },
        take: CLAIM_LIMIT,
      });
      const compiled = await compileInTx(tx, config, {
        actorId: options.actorId ?? null,
        touched: [],
      });
      if (waiting.length)
        await tx.gatewayConfigChange.updateMany({
          where: { id: { in: waiting.map((row) => row.id) } },
          data: { compiledAt: new Date(), version: compiled.version },
        });
      return { ...compiled, claimed: waiting.map((row) => Number(row.id)) };
    },
    { timeout: 15_000 },
  );
}

/** What a committed change's answer says about the gateway configuration. */
export type Settled = {
  /** The version that contains the change; null while not configured or not compiled yet. */
  configVersion: number | null;
  /** The compile has not included it yet (a gateway-wide problem, or it took too long). */
  pending: boolean;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * After the commit: compiles (or waits for the compile another request runs) until the change is
 * in a version, for at most `waitMs`. The pending case is finished by the 30-second sweep.
 */
export async function settleChange(
  db: Db,
  config: Config,
  change: number,
  options: { actorId?: string | null; waitMs?: number } = {},
): Promise<Settled> {
  const deadline = Date.now() + (options.waitMs ?? SETTLE_WAIT_MS);
  let pause = 2;
  for (;;) {
    let pass: Pass | "busy";
    try {
      pass = await compilePass(db, config, options);
    } catch (error) {
      if (!(error instanceof ConfigInvalidError)) throw error;
      pass = "busy";
      if (Date.now() >= deadline) return { configVersion: null, pending: true };
    }
    if (pass !== "busy" && pass.claimed.includes(change))
      return { configVersion: pass.version, pending: false };
    // Another compile ran (or runs) and may have stamped it.
    const row = await db.gatewayConfigChange.findUnique({
      where: { id: BigInt(change) },
      select: { compiledAt: true, version: true },
    });
    // Gone only after it was compiled and kept for an hour.
    if (!row) return { configVersion: await latestVersion(db), pending: false };
    if (row.compiledAt) return { configVersion: row.version, pending: false };
    if (Date.now() >= deadline) return { configVersion: null, pending: true };
    if (pass === "busy") {
      await sleep(pause);
      pause = Math.min(pause * 2, 25);
    }
  }
}

/**
 * The safety sweep: compiles whatever is left (a replica that stopped between commit and
 * compile, a gateway-wide problem that is fixed now, a deployment setting) and forgets old
 * compiled changes. Null when another compile holds the lock or nothing could be compiled.
 */
export async function sweepChanges(db: Db, config: Config, now = new Date()): Promise<Pass | null> {
  await db.gatewayConfigChange.deleteMany({
    where: { compiledAt: { lt: new Date(now.getTime() - KEEP_COMPILED_MS) } },
  });
  try {
    const pass = await compilePass(db, config);
    return pass === "busy" ? null : pass;
  } catch (error) {
    if (error instanceof ConfigInvalidError) return null;
    throw error;
  }
}
