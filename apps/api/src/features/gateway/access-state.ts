import { Prisma } from "../../generated/prisma/client.ts";
import type { ChangeSource } from "../../lib/change-listener.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import {
  accessDeltaSchema,
  applyToContent,
  diffAccess,
  type AccessContent,
} from "../app-routes/access-delta.ts";
import { accessStateSchema } from "../app-routes/gateway-access.ts";
import { memberRoles } from "../app-routes/member-access.ts";
import { sealFingerprint } from "../app-routes/gateway-identity.ts";
import { canonicalJson, signConfig } from "../app-routes/gateway-config.ts";
import { contentDigest, SignedStream } from "./signed-stream.ts";
import { endRotationOverlaps } from "../access-tokens/tokens.ts";
import { pruneSubjectLinks } from "../app-directory/directory.ts";
import { pruneGuests } from "../gateway-guests/store.ts";

/**
 * The gateway's access state as Keyway builds it: who may use each routed app. The content of a
 * generation depends only on the database at that generation, never on the clock, so every
 * replica builds the same bytes for it. Expiry is checked by the agent; expired rows leave the
 * state when housekeeping deletes them (which bumps the generation).
 */

export type { AccessContent };
type Client = Db | Prisma.TransactionClient;

export async function currentGeneration(db: Client): Promise<number> {
  const row = await db.gatewayAuthState.findUnique({ where: { id: 1 } });
  return Number(row?.generation ?? 0);
}

const byKey =
  <T>(key: (row: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

/** What each part of the access state reads. The triggers that feed a part rotate its mark. */
export const accessParts = {
  sessions: (tx: Client) =>
    tx.gatewaySession.findMany({
      where: {
        session: { revokedAt: null, recoveryOnly: false },
        user: { status: "ACTIVE", mfaRecoveryRequired: false },
      },
      select: {
        tokenHash: true,
        userId: true,
        routeId: true,
        expiresAt: true,
        session: { select: { expiresAt: true } },
      },
    }),
  // External people: sessions whose grant and guest Keyway sign-in still stand. Times are not
  // filtered here (the agent checks them); housekeeping deletes what ran out.
  guests: (tx: Client) =>
    tx.externalSession.findMany({
      where: { grant: { status: "ACTIVE" }, portalSession: { revokedAt: null } },
      select: {
        tokenHash: true,
        routeId: true,
        expiresAt: true,
        portalSession: { select: { expiresAt: true } },
        grant: {
          select: {
            id: true,
            routeId: true,
            subject: true,
            email: true,
            expiresAt: true,
            person: { select: { displayName: true } },
          },
        },
      },
    }),
  // Only tokens the gateway accepts; directory-only tokens never reach an agent.
  tokens: (tx: Client) =>
    tx.accessToken.findMany({
      where: { revokedAt: null, scopes: { has: "GATEWAY" } },
      select: {
        id: true,
        tokenHash: true,
        ownerId: true,
        rateLimit: true,
        expiresAt: true,
        previousHash: true,
        previousValidUntil: true,
        routes: { select: { routeId: true } },
      },
    }),
  routes: (tx: Client) =>
    tx.appRoute.findMany({
      select: {
        id: true,
        memberRolesOnly: true,
        application: { select: { roles: { select: { role: { select: { key: true } } } } } },
      },
    }),
  users: (tx: Client, ids: string[]) =>
    tx.user.findMany({
      where: { id: { in: ids }, status: "ACTIVE", mfaRecoveryRequired: false },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        roles: { select: { role: { select: { key: true } } } },
      },
    }),
  // The oldest unretired key: a scheduled successor waits until the active key is retired (that
  // update bumps the generation), so the choice never depends on the time of the build.
  key: (tx: Client, fingerprint: string) =>
    tx.gatewayIdentityKey.findFirst({
      where: { retiredAt: null, sealedFor: fingerprint },
      orderBy: [{ createdAt: "asc" }, { kid: "asc" }],
      select: { kid: true, sealed: true },
    }),
};

/** One part's rows as read at `mark`; reused while the mark is unchanged. */
class Slot<T> {
  private kept: { mark: string; rows: T } | null = null;
  /** Queries run for this part, for tests and metrics. */
  reads = 0;
  async get(mark: string, read: () => Promise<T>): Promise<T> {
    if (this.kept?.mark === mark) return this.kept.rows;
    this.reads++;
    const rows = await read();
    this.kept = { mark, rows };
    return rows;
  }
}

/**
 * The parts of the last build. Users are kept per id while their mark is unchanged, so a
 * sign-in reads only accounts not seen yet. One cache per stream: its builds run one at a time.
 */
export class AccessPartsCache {
  readonly sessions = new Slot<Rows["sessions"]>();
  readonly guests = new Slot<GuestSessionRow[]>();
  readonly tokens = new Slot<Rows["tokens"]>();
  readonly routes = new Slot<Rows["routes"]>();
  readonly key = new Slot<{ kid: string; sealed: string } | null>();
  /** Null for an id the query did not return (not an active account). */
  users: { mark: string; rows: Map<string, Rows["users"][number] | null> } | null = null;
  userReads = 0;
}

/**
 * Reads the content in one REPEATABLE READ transaction: the generation, the part marks and every
 * row are from the same snapshot, and the triggers bump the generation (and rotate the marks of
 * the parts they feed) in the transaction that changed anything here. The sealed signing key is
 * the one for the agent token with this fingerprint (every agent signs `X-Keyway-Identity`).
 */
export function readAccessContent(
  db: Db,
  identity: { fingerprint: string },
  cache?: AccessPartsCache,
): Promise<AccessContent> {
  return db.$transaction((tx) => accessContentIn(tx, identity, cache), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

export async function accessContentIn(
  tx: Client,
  identity: { fingerprint: string },
  cache?: AccessPartsCache,
): Promise<AccessContent> {
  // The first read fixes the snapshot every later read sees, the marks included.
  const state = await tx.gatewayAuthState.findUnique({ where: { id: 1 } });
  const generation = Number(state?.generation ?? 0);
  // Every mark or none: without them (a reader that predates the columns) nothing is reused.
  const marked =
    state &&
    [
      state.sessionsMark,
      state.guestsMark,
      state.tokensMark,
      state.usersMark,
      state.routesMark,
      state.keyMark,
    ].every((mark) => typeof mark === "string" && mark.length > 0);
  const marks = marked && cache ? { ...state, cache } : null;
  const sessions = await (marks
    ? marks.cache.sessions.get(marks.sessionsMark, () => accessParts.sessions(tx))
    : accessParts.sessions(tx));
  const guestSessions = await (marks
    ? marks.cache.guests.get(marks.guestsMark, () => accessParts.guests(tx))
    : accessParts.guests(tx));
  const tokens = await (marks
    ? marks.cache.tokens.get(marks.tokensMark, () => accessParts.tokens(tx))
    : accessParts.tokens(tx));
  const routes = await (marks
    ? marks.cache.routes.get(marks.routesMark, () => accessParts.routes(tx))
    : accessParts.routes(tx));
  const ids = new Set([
    ...sessions.map((row) => row.userId),
    ...tokens.flatMap((row) => (row.ownerId ? [row.ownerId] : [])),
  ]);
  let users: Rows["users"];
  if (marks) {
    const { cache } = marks;
    if (cache.users?.mark !== marks.usersMark)
      cache.users = { mark: marks.usersMark, rows: new Map() };
    const known = cache.users.rows;
    const missing = [...ids].filter((id) => !known.has(id));
    if (missing.length) {
      cache.userReads++;
      // Only after the read succeeded: a null entry means "not an active account".
      const found = await accessParts.users(tx, missing);
      for (const id of missing) known.set(id, null);
      for (const row of found) known.set(row.id, row);
    }
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    users = [...ids].flatMap((id) => known.get(id) ?? []);
  } else users = await accessParts.users(tx, [...ids]);
  const readKey = () => accessParts.key(tx, identity.fingerprint);
  const key = await (marks ? marks.cache.key.get(marks.keyMark, readKey) : readKey());
  return accessContent(
    generation,
    { sessions, tokens, routes, users, guestSessions },
    key && { kid: key.kid, sealed: key.sealed },
  );
}

type GuestSessionRow = {
  tokenHash: string;
  routeId: string;
  expiresAt: Date;
  portalSession: { expiresAt: Date };
  grant: {
    id: string;
    routeId: string;
    subject: string;
    email: string;
    expiresAt: Date | null;
    person: { displayName: string | null } | null;
  };
};

type Rows = {
  guestSessions?: GuestSessionRow[];
  sessions: {
    tokenHash: string;
    userId: string;
    routeId: string;
    expiresAt: Date;
    session: { expiresAt: Date };
  }[];
  tokens: {
    id: string;
    tokenHash: string;
    ownerId: string | null;
    rateLimit: number | null;
    expiresAt: Date | null;
    previousHash?: string | null;
    previousValidUntil?: Date | null;
    routes: { routeId: string }[];
  }[];
  routes: {
    id: string;
    memberRolesOnly: boolean;
    application: { roles: { role: { key: string } }[] };
  }[];
  users: {
    id: string;
    username: string;
    email: string;
    displayName: string;
    roles: { role: { key: string } }[];
  }[];
};

/** The content for these rows, in a fixed order whatever order the database returned. */
export function accessContent(
  generation: number,
  rows: Rows,
  key: { kid: string; sealed: string } | null,
): AccessContent {
  const token = (row: Rows["tokens"][number], hash: string, expiresAt: Date | null) => ({
    id: row.id,
    hash,
    owner: row.ownerId,
    routes: row.routes.map((link) => link.routeId).sort(),
    rateLimit: row.rateLimit,
    expiresAt: expiresAt?.getTime() ?? null,
  });
  const earlier = (a: Date | null, b: Date) => (a && a < b ? a : b);
  const state = accessStateSchema.omit({ issuedAt: true }).parse({
    format: 2,
    generation,
    users: rows.users
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        roles: user.roles.map((row) => row.role.key).sort(),
        // Keyway has no profile pictures yet, so `picture` is never set.
        name: user.displayName,
      }))
      .sort(byKey((row) => row.id)),
    guests: [
      ...new Map(
        (rows.guestSessions ?? []).map((row) => [
          row.grant.id,
          {
            id: row.grant.id,
            route: row.grant.routeId,
            sub: row.grant.subject,
            email: row.grant.email,
            ...(row.grant.person?.displayName && { name: row.grant.person.displayName }),
            expiresAt: row.grant.expiresAt?.getTime() ?? null,
          },
        ]),
      ).values(),
    ].sort(byKey((row) => row.id)),
    sessions: [
      ...rows.sessions.map((row) => ({
        hash: row.tokenHash,
        route: row.routeId,
        kind: "member",
        principal: row.userId,
        expiresAt: Math.min(row.expiresAt.getTime(), row.session.expiresAt.getTime()),
      })),
      ...(rows.guestSessions ?? []).map((row) => ({
        hash: row.tokenHash,
        route: row.routeId,
        kind: "guest",
        principal: row.grant.id,
        expiresAt: Math.min(row.expiresAt.getTime(), row.portalSession.expiresAt.getTime()),
      })),
    ].sort(byKey((row) => row.hash)),
    tokens: rows.tokens
      .flatMap((row) => [
        token(row, row.tokenHash, row.expiresAt),
        // A rotated token's old secret, until its overlap ends (housekeeping then clears it).
        ...(row.previousHash && row.previousValidUntil
          ? [token(row, row.previousHash, earlier(row.expiresAt, row.previousValidUntil))]
          : []),
      ])
      .sort(byKey((row) => row.hash)),
    routes: rows.routes
      .map((route) => ({
        id: route.id,
        roles: memberRoles(route, route.application.roles.map((row) => row.role.key).sort()),
      }))
      .sort(byKey((row) => row.id)),
    ...(key && { identityKey: key }),
  });
  return state;
}

/** A signed delta as sent: `access` in a stream reply, with `delta: true`. */
export type SignedDelta = {
  generation: number;
  digest: string;
  body: string;
  signature: string;
  delta: true;
};

/**
 * Signed deltas between the snapshots the stream keeps. One per (from, to) pair, reused for a
 * few seconds, so agents waiting on the same change share one diff and one signature. An
 * empty delta (same generation) only renews the age of an agent's copy.
 */
export class AccessDeltas {
  private readonly cache = new Map<string, { at: number; value: SignedDelta }>();
  private readonly stream: SignedStream<AccessContent>;
  private readonly sign: (body: string) => string;
  private readonly now: () => number;
  private readonly reuseMs: number;
  constructor(
    stream: SignedStream<AccessContent>,
    sign: (body: string) => string,
    now: () => number = Date.now,
    reuseMs = 5_000,
  ) {
    this.stream = stream;
    this.sign = sign;
    this.now = now;
    this.reuseMs = reuseMs;
  }
  /** Null when the agent's state is not one this process kept: it needs a full snapshot. */
  async from(held: { generation: number; digest: string }, atLeast: number) {
    const base = this.stream.recent(held.generation);
    if (!base || base.digest !== held.digest) return null;
    const target = await this.stream.snapshot(Math.max(atLeast, held.generation));
    if (target.generation < held.generation) return null;
    const key = `${held.generation}:${target.generation}`;
    const now = this.now();
    const kept = this.cache.get(key);
    if (kept && now - kept.at >= 0 && now - kept.at < this.reuseMs) return kept.value;
    const delta = accessDeltaSchema.parse({
      format: 2,
      kind: "delta",
      from: base.generation,
      fromDigest: base.digest,
      generation: target.generation,
      digest: target.digest,
      issuedAt: new Date(now).toISOString(),
      ...diffAccess(base.content, target.content),
    });
    // Only a delta that reproduces the target exactly is ever sent.
    if (contentDigest(applyToContent(base.content, delta)) !== target.digest) return null;
    const body = canonicalJson(delta);
    const value: SignedDelta = {
      generation: target.generation,
      digest: target.digest,
      body,
      signature: this.sign(body),
      delta: true,
    };
    this.cache.set(key, { at: now, value });
    for (const [cached, entry] of this.cache)
      if (now - entry.at >= this.reuseMs) this.cache.delete(cached);
    return value;
  }
}

/** The access state stream (every agent signs identities) and its deltas. */
export function createAccessStreams(
  db: Db,
  signingKey: string,
  agentToken: string,
  changes?: ChangeSource,
) {
  const sign = (body: string) => signConfig(body, signingKey);
  const readGeneration = () => currentGeneration(db);
  const fingerprint = sealFingerprint(agentToken);
  const parts = new AccessPartsCache();
  const identity = new SignedStream({
    readGeneration,
    sign,
    project: () => readAccessContent(db, { fingerprint }, parts),
    ...(changes && { wakeOn: { changes, topic: "access" } }),
  });
  return {
    identity,
    deltas: new AccessDeltas(identity, sign),
  };
}

/**
 * Removes gateway sessions past their own or their Keyway sign-in's expiry, so they leave the
 * access state. Deletes only when there is something to delete: the table's statement trigger
 * bumps the generation even for an empty DELETE.
 */
export async function pruneExpiredGatewaySessions(db: Db, now = new Date()): Promise<number> {
  const expired = {
    OR: [{ expiresAt: { lte: now } }, { session: { expiresAt: { lte: now } } }],
  };
  if (!(await db.gatewaySession.findFirst({ where: expired, select: { id: true } }))) return 0;
  return (await db.gatewaySession.deleteMany({ where: expired })).count;
}

/** Every minute, so an expired session leaves agents' memory soon after its expiry. */
export function startGatewayHousekeeping(db: Db, coordination?: JobCoordination): ScheduledJob {
  return every(
    "Gateway housekeeping",
    60_000,
    async () => {
      await pruneExpiredGatewaySessions(db);
      // A rotated token's old secret stops working when its overlap ends.
      await endRotationOverlaps(db);
      await pruneSubjectLinks(db);
      await pruneGuests(db);
    },
    exclusive(coordination),
  );
}
