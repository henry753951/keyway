import type { Db } from "../../lib/db.ts";
import {
  generateIdentityKey,
  sealFingerprint,
  sealIdentityKey,
  type IdentityJwk,
} from "../app-routes/gateway-identity.ts";

/**
 * Gateway identity signing keys. The API generates each P-256 key, keeps only the public JWK and
 * the private key sealed for the agent token, and never stores or logs the private key in the
 * clear.
 *
 * Rotation publishes the next key first and lets agents sign with it only after
 * IDENTITY_KEY_LEAD_MS, longer than the key set's HTTP cache lifetime, so an app holding a cached
 * key set already has (or refetches) the new key before it sees it. Once the new key is active
 * the old one is retired, and stays published for IDENTITY_KEY_GRACE_MS. An emergency rotation
 * (or a changed agent token, which makes sealed keys useless) switches at once.
 */

/** Keys rotate on their own after this long. */
export const IDENTITY_KEY_ROTATE_MS = 30 * 24 * 60 * 60 * 1000;
/** A new key is published this long before agents sign with it. */
export const IDENTITY_KEY_LEAD_MS = 10 * 60 * 1000;
/** A retired key stays in the published key set this long (assertions live 60 s). */
export const IDENTITY_KEY_GRACE_MS = 24 * 60 * 60 * 1000;
/** How long one API process trusts its last look at the active key. */
const CHECK_MS = 60_000;

export type ActiveIdentityKey = { kid: string; sealed: string };
type KeyRow = { kid: string; sealed: string; sealedFor: string; createdAt: Date };

let checked: { fingerprint: string; at: number; key: ActiveIdentityKey } | null = null;

/** Forgets the cached active key (tests, and after a manual rotation in this process). */
export function forgetIdentityKey() {
  checked = null;
}

/** Of the unretired keys (newest first): the newest past its lead time, else the newest. */
const signingKey = (rows: KeyRow[], now: Date) =>
  rows.find((row) => now.getTime() - row.createdAt.getTime() >= IDENTITY_KEY_LEAD_MS) ?? rows[0];

/**
 * Adds a key. Scheduled rotations (`immediate: false`) only publish it; `immediate` retires the
 * others now, and `revokePrevious` also takes them out of the published set (suspected
 * compromise). The table's trigger bumps the access generation, so agents get it in ~1 s.
 */
export async function rotateIdentityKey(
  db: Db,
  agentToken: string,
  options: {
    now?: Date;
    immediate?: boolean;
    revokePrevious?: boolean;
    /** Checked under the lock with the unretired keys; false skips the rotation. */
    onlyIf?: (rows: KeyRow[]) => boolean;
  } = {},
): Promise<ActiveIdentityKey | null> {
  const now = options.now ?? new Date();
  const immediate = options.immediate ?? true;
  const created = await db.$transaction(async (tx) => {
    // One rotation at a time across API replicas.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7426, 1)`;
    const rows = await tx.gatewayIdentityKey.findMany({
      where: { retiredAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (options.onlyIf && !options.onlyIf(rows)) return null;
    if (immediate || options.revokePrevious)
      await tx.gatewayIdentityKey.updateMany({
        where: options.revokePrevious ? {} : { retiredAt: null },
        data: {
          retiredAt: options.revokePrevious ? new Date(now.getTime() - IDENTITY_KEY_GRACE_MS) : now,
        },
      });
    await tx.gatewayIdentityKey.deleteMany({
      where: { retiredAt: { lt: new Date(now.getTime() - 2 * IDENTITY_KEY_GRACE_MS) } },
    });
    const { publicJwk, privateDer } = generateIdentityKey();
    const sealed = sealIdentityKey(privateDer, publicJwk.kid, agentToken);
    privateDer.fill(0);
    return tx.gatewayIdentityKey.create({
      data: {
        kid: publicJwk.kid,
        publicJwk,
        sealed,
        sealedFor: sealFingerprint(agentToken),
        // An immediate key is active at once; a scheduled one waits for its lead time.
        createdAt: immediate ? new Date(now.getTime() - IDENTITY_KEY_LEAD_MS) : now,
      },
    });
  });
  checked = null;
  return created && { kid: created.kid, sealed: created.sealed };
}

/**
 * The key agents sign with: created on first use, a successor published 30 days later and
 * switched to after its lead time, replaced at once when the agent token changed.
 */
export async function activeIdentityKey(
  db: Db,
  agentToken: string,
  now = new Date(),
): Promise<ActiveIdentityKey | null> {
  const fingerprint = sealFingerprint(agentToken);
  if (checked?.fingerprint === fingerprint && now.getTime() - checked.at < CHECK_MS)
    return checked.key;
  const unretired = () =>
    db.gatewayIdentityKey.findMany({ where: { retiredAt: null }, orderBy: { createdAt: "desc" } });
  let rows: KeyRow[] = await unretired();
  const usable = (list: KeyRow[]) => {
    const key = signingKey(list, now);
    return Boolean(key && key.sealedFor === fingerprint);
  };
  if (!usable(rows)) {
    await rotateIdentityKey(db, agentToken, { now, onlyIf: (list) => !usable(list) });
    rows = await unretired();
  } else if (now.getTime() - rows[0]!.createdAt.getTime() >= IDENTITY_KEY_ROTATE_MS) {
    // Time for a successor: publish it now, sign with it after the lead time.
    await rotateIdentityKey(db, agentToken, {
      now,
      immediate: false,
      onlyIf: (list) =>
        Boolean(list[0] && now.getTime() - list[0].createdAt.getTime() >= IDENTITY_KEY_ROTATE_MS),
    });
    rows = await unretired();
  }
  const active = signingKey(rows, now);
  if (!active || active.sealedFor !== fingerprint) return null;
  // Keys older than the active one are done: retire them (still published for the grace period).
  const older = rows.filter((row) => row.createdAt < active.createdAt).map((row) => row.kid);
  if (older.length)
    await db.gatewayIdentityKey.updateMany({
      where: { kid: { in: older }, retiredAt: null },
      data: { retiredAt: now },
    });
  const key = { kid: active.kid, sealed: active.sealed };
  checked = { fingerprint, at: now.getTime(), key };
  return key;
}

/** The public key set: every unretired key (active and upcoming) and recently retired ones. */
export async function publishedIdentityKeys(
  db: Db,
  now = new Date(),
): Promise<{ keys: IdentityJwk[] }> {
  const rows = await db.gatewayIdentityKey.findMany({
    where: {
      OR: [
        { retiredAt: null },
        { retiredAt: { gt: new Date(now.getTime() - IDENTITY_KEY_GRACE_MS) } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  return { keys: rows.map((row) => row.publicJwk as IdentityJwk) };
}
