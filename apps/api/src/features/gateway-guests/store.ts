import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { digestHex } from "../app-routes/gateway-access.ts";
import { routeHost, type RouteSuffixes } from "../app-routes/suffixes.ts";
import {
  admission,
  guestSubject,
  patternDecision,
  type Admission,
  type GuestKeys,
} from "./admission.ts";

/**
 * External people in the database: the routes' guest policies, admission (with the PATTERN
 * grant it may create), guest browser and app sessions, and their cleanup.
 */

type Client = Db | Prisma.TransactionClient;

/** Requests stay pending this long; after a decline, the person may ask again after this. */
export const REQUEST_PENDING_MS = 14 * 86_400_000;
export const REQUEST_COOLDOWN_MS = 7 * 86_400_000;
/** At most this many app sessions per person and route; the oldest goes at sign-in. */
export const SESSIONS_PER_ROUTE = 5;

export type GuestPolicy = {
  requestAccess: boolean;
  maxSessionSeconds: number;
  defaultSessionSeconds: number;
  nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
  welcomeText: string | null;
  contactEmail: string | null;
  defaultGrantDays: number | null;
  patterns: { id: string; effect: "ALLOW" | "DENY"; pattern: string; note: string | null }[];
};
/** A route that never saved a policy: approved defaults (app maximum 7 days). */
export const policyDefaults: Omit<GuestPolicy, "patterns"> = {
  requestAccess: false,
  maxSessionSeconds: 7 * 86_400,
  defaultSessionSeconds: 86_400,
  nameMode: "OPTIONAL",
  welcomeText: null,
  contactEmail: null,
  defaultGrantDays: null,
};

export type GuestRoute = {
  id: string;
  appId: string;
  name: string;
  iconId: string | null;
  host: string;
  enabled: boolean;
  accessMode: "PUBLIC" | "SIGN_IN";
  membersEnabled: boolean;
  externalsEnabled: boolean;
  ownerId: string | null;
  policy: GuestPolicy;
};

export async function guestRoute(
  db: Client,
  suffixes: RouteSuffixes,
  routeId: string,
): Promise<GuestRoute | null> {
  const route = await db.appRoute.findUnique({
    where: { id: routeId },
    include: {
      application: {
        select: { id: true, name: true, iconId: true, ownerId: true },
      },
      externalPolicy: { include: { patterns: { orderBy: { createdAt: "asc" } } } },
    },
  });
  if (!route) return null;
  const host = routeHost(suffixes, route);
  if (!host) return null;
  const stored = route.externalPolicy;
  return {
    id: route.id,
    appId: route.application.id,
    name: route.application.name,
    iconId: route.application.iconId,
    host,
    enabled: route.enabled,
    accessMode: route.accessMode,
    membersEnabled: route.membersEnabled,
    externalsEnabled: route.externalsEnabled,
    ownerId: route.application.ownerId,
    policy: {
      ...policyDefaults,
      ...(stored && {
        requestAccess: stored.requestAccess,
        maxSessionSeconds: stored.maxSessionSeconds,
        defaultSessionSeconds: stored.defaultSessionSeconds,
        nameMode: stored.nameMode,
        welcomeText: stored.welcomeText,
        contactEmail: stored.contactEmail,
        defaultGrantDays: stored.defaultGrantDays,
      }),
      patterns: (stored?.patterns ?? []).map((row) => ({
        id: row.id,
        effect: row.effect,
        pattern: row.pattern,
        note: row.note,
      })),
    },
  };
}

/** An email that belongs to a Keyway account: such people sign in as members. */
export async function isMemberEmail(db: Client, email: string): Promise<boolean> {
  return Boolean(
    await db.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    }),
  );
}

/**
 * Whether the person may use the route now. An ALLOW pattern creates their PATTERN grant, so
 * the guest list shows everyone who got in and an owner can revoke them one by one.
 */
export async function admit(
  tx: Prisma.TransactionClient,
  keys: GuestKeys,
  route: Pick<GuestRoute, "id" | "policy">,
  email: string,
  personId: string | null,
  now = new Date(),
): Promise<{ admission: Admission; grantId: string | null }> {
  const grant = await tx.externalGrant.findUnique({
    where: { routeId_email: { routeId: route.id, email } },
  });
  const decided = admission(grant, route.policy.patterns, email, now);
  if (!decided.admitted) return { admission: decided, grantId: null };
  if (grant) {
    if (personId && grant.personId !== personId)
      await tx.externalGrant.update({ where: { id: grant.id }, data: { personId } });
    return { admission: decided, grantId: grant.id };
  }
  const created = await tx.externalGrant.upsert({
    where: { routeId_email: { routeId: route.id, email } },
    create: {
      routeId: route.id,
      email,
      subject: guestSubject(keys.subject, route.id, email),
      personId,
      source: "PATTERN",
    },
    update: {},
  });
  return { admission: decided, grantId: created.id };
}

/**
 * After a route's guest access narrows (a rule removed or a DENY rule added, or 外部人員 turned off),
 * ends what no longer qualifies, in the caller's transaction: PATTERN grants the rules no longer admit
 * are deleted with their sessions (they are derived, so a later ALLOW rule admits the person again);
 * with 外部人員 off every guest session of the route ends and every PATTERN grant goes, while the
 * owner's own guest list stays for when it is turned back on. Returns how many grants were removed and
 * sessions ended.
 */
export async function reconcileGuestAdmissions(
  tx: Prisma.TransactionClient,
  routeId: string,
  options: { externalsEnabled: boolean },
): Promise<{ grants: number; sessions: number }> {
  let sessions = 0;
  if (!options.externalsEnabled) {
    if (await tx.externalSession.findFirst({ where: { routeId }, select: { id: true } }))
      sessions = (await tx.externalSession.deleteMany({ where: { routeId } })).count;
  }
  const grants = await tx.externalGrant.findMany({
    where: { routeId, source: "PATTERN", status: "ACTIVE" },
    select: { id: true, email: true },
  });
  if (!grants.length) return { grants: 0, sessions };
  const patterns = options.externalsEnabled
    ? await tx.externalEmailPattern.findMany({
        where: { routeId },
        select: { effect: true, pattern: true },
      })
    : [];
  const stale = grants
    .filter((grant) => patternDecision(patterns, grant.email) !== "allow")
    .map((grant) => grant.id);
  if (!stale.length) return { grants: 0, sessions };
  sessions += (await tx.externalSession.deleteMany({ where: { grantId: { in: stale } } })).count;
  await tx.externalGrant.deleteMany({ where: { id: { in: stale } } });
  return { grants: stale.length, sessions };
}

const token = () => randomBytes(32).toString("base64url");
export const tokenDigest = (value: string) => createHash("sha256").update(value).digest("hex");

/** A guest's sign-in on the Keyway origin (the cookie value is returned once). */
export async function createPortalSession(
  tx: Prisma.TransactionClient,
  personId: string,
  stay: { seconds: number; persistent: boolean },
  userAgent: string | null,
  now = new Date(),
) {
  const value = token();
  const session = await tx.externalPortalSession.create({
    data: {
      tokenHash: tokenDigest(value),
      personId,
      persistent: stay.persistent,
      expiresAt: new Date(now.getTime() + stay.seconds * 1000),
      userAgent: userAgent?.slice(0, 300) ?? null,
    },
  });
  return { value, session };
}

/** The guest browser session behind a cookie value, if it is current. */
export async function currentPortalSession(
  db: Client,
  value: string | undefined,
  now = new Date(),
) {
  if (!value || value.length > 100) return null;
  const session = await db.externalPortalSession.findUnique({
    where: { tokenHash: tokenDigest(value) },
    include: { person: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= now) return null;
  return session;
}

/** A one-time code the agent redeems for the guest's app session (60 s). */
export async function issueGuestCode(
  tx: Prisma.TransactionClient,
  input: {
    appId: string;
    personId: string;
    grantId: string;
    portalSessionId: string;
    state: string;
    returnUrl: string;
  },
  now = new Date(),
) {
  const code = token();
  await tx.gatewayCode.create({
    data: {
      codeHash: tokenDigest(code),
      stateHash: tokenDigest(input.state),
      appId: input.appId,
      personId: input.personId,
      grantId: input.grantId,
      guestSessionId: input.portalSessionId,
      returnUrl: input.returnUrl,
      expiresAt: new Date(now.getTime() + 60_000),
    },
  });
  return code;
}

/**
 * The app session for a redeemed guest code: it ends with the earliest of the browser session,
 * the route's maximum stay and the grant. The oldest sessions beyond the per-route cap go.
 */
export async function createGuestAppSession(
  tx: Prisma.TransactionClient,
  input: {
    personId: string;
    routeId: string;
    grantId: string;
    portalSession: { id: string; expiresAt: Date };
    maxSeconds: number;
    grantExpiresAt: Date | null;
  },
  now = new Date(),
) {
  const value = token();
  const ends = [
    input.portalSession.expiresAt.getTime(),
    now.getTime() + input.maxSeconds * 1000,
    ...(input.grantExpiresAt ? [input.grantExpiresAt.getTime()] : []),
  ];
  const existing = await tx.externalSession.findMany({
    where: { personId: input.personId, routeId: input.routeId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const stale = existing.slice(SESSIONS_PER_ROUTE - 1).map((row) => row.id);
  if (stale.length) await tx.externalSession.deleteMany({ where: { id: { in: stale } } });
  const session = await tx.externalSession.create({
    data: {
      tokenHash: digestHex(value),
      personId: input.personId,
      routeId: input.routeId,
      grantId: input.grantId,
      portalSessionId: input.portalSession.id,
      expiresAt: new Date(Math.min(...ends)),
    },
  });
  await tx.externalGrant.update({ where: { id: input.grantId }, data: { lastSignInAt: now } });
  await tx.externalPerson.update({ where: { id: input.personId }, data: { lastSeenAt: now } });
  return { value, session };
}

/** Sign-outs reported by agents (`/_keyway/logout`). */
export async function revokeGuestSessionHashes(db: Db, hashes: string[]): Promise<number> {
  const where = { tokenHash: { in: hashes } };
  if (!(await db.externalSession.findFirst({ where, select: { id: true } }))) return 0;
  return (await db.externalSession.deleteMany({ where })).count;
}

/** 「登出所有人」 for guests of one route. */
export async function revokeRouteGuestSessions(db: Db, routeId: string): Promise<number> {
  if (!(await db.externalSession.findFirst({ where: { routeId }, select: { id: true } }))) return 0;
  return (await db.externalSession.deleteMany({ where: { routeId } })).count;
}

/**
 * Removes what has run out. Each delete runs only when there is something to delete (the
 * statement triggers bump the access generation even for an empty one).
 */
export async function pruneGuests(db: Db, now = new Date()): Promise<Record<string, number>> {
  const day = 86_400_000;
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const counts: Record<string, number> = {};
  // App sessions at their own end, their grant's, or their browser session's.
  const sessions: Prisma.ExternalSessionWhereInput = {
    OR: [
      { expiresAt: { lte: now } },
      { grant: { expiresAt: { lte: now } } },
      { grant: { status: "REVOKED" } },
      { portalSession: { OR: [{ expiresAt: { lte: now } }, { revokedAt: { not: null } }] } },
    ],
  };
  if (await db.externalSession.findFirst({ where: sessions, select: { id: true } }))
    counts.sessions = (await db.externalSession.deleteMany({ where: sessions })).count;
  const portal: Prisma.ExternalPortalSessionWhereInput = {
    OR: [{ expiresAt: { lte: ago(day) } }, { revokedAt: { lte: ago(day) } }],
  };
  if (await db.externalPortalSession.findFirst({ where: portal, select: { id: true } }))
    counts.portalSessions = (await db.externalPortalSession.deleteMany({ where: portal })).count;
  // Kept a day after sending: they are the per-email and per-route quota.
  counts.flows = (
    await db.externalSignInFlow.deleteMany({ where: { createdAt: { lte: ago(day) } } })
  ).count;
  counts.requests = (
    await db.externalAccessRequest.deleteMany({ where: { expiresAt: { lte: now } } })
  ).count;
  // Active grants 30 days past their end (revoked ones stay: they are deliberate denials).
  const grants: Prisma.ExternalGrantWhereInput = {
    status: "ACTIVE",
    expiresAt: { lte: ago(30 * day) },
  };
  if (await db.externalGrant.findFirst({ where: grants, select: { id: true } }))
    counts.grants = (await db.externalGrant.deleteMany({ where: grants })).count;
  // People with nothing left, not seen for 30 days.
  const people: Prisma.ExternalPersonWhereInput = {
    grants: { none: {} },
    requests: { none: {} },
    sessions: { none: {} },
    portalSessions: { none: {} },
    createdAt: { lte: ago(day) },
    OR: [{ lastSeenAt: null }, { lastSeenAt: { lte: ago(30 * day) } }],
  };
  if (await db.externalPerson.findFirst({ where: people, select: { id: true } }))
    counts.people = (await db.externalPerson.deleteMany({ where: people })).count;
  return counts;
}

/** 存取預覽 for an email that is not a member's: what admission would say (nothing is created). */
export async function previewGuest(
  db: Client,
  route: {
    id: string;
    externalPolicy: { patterns: { effect: "ALLOW" | "DENY"; pattern: string }[] } | null;
  },
  email: string,
  now = new Date(),
) {
  const grant = await db.externalGrant.findUnique({
    where: { routeId_email: { routeId: route.id, email } },
    select: { status: true, expiresAt: true },
  });
  const decided = admission(grant, route.externalPolicy?.patterns ?? [], email, now);
  return { admitted: decided.admitted, reason: decided.reason };
}
