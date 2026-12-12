import { createRoute, z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  adminVerificationError,
  json,
  type RouteContext,
  type Authenticated,
} from "../../http/context.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { Config } from "../../lib/config.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { hasAdminRole, isRecentSignIn } from "../../lib/security.ts";
import { nasConfigured } from "../nas/dsm.ts";
import { nasRuntime } from "../nas/settings.ts";
import { reconcileNasUser } from "../nas/sync.ts";

const identitySchema = z.object({
  provider: z.string(),
  providerUserId: z.string(),
  username: z.string(),
});
const nasReference = z.object({ username: z.string(), uid: z.number().int().nullable() });
export const userDeletionSchema = z
  .object({
    user: z.object({
      id: z.uuid(),
      username: z.string(),
      displayName: z.string(),
      kind: z.literal("PERSON"),
    }),
    self: z.boolean(),
    lastAdmin: z.boolean(),
    sessions: z.number().int(),
    cliSessions: z.number().int(),
    passkeys: z.number().int(),
    apiTokens: z.number().int(),
    accessTokens: z.number().int(),
    pushDevices: z.number().int(),
    announcements: z.number().int(),
    roles: z.array(z.string()),
    signInLinks: z.array(z.string()),
    apps: z.array(z.object({ id: z.uuid(), slug: z.string(), name: z.string() })),
    nas: nasReference
      .extend({ action: z.enum(["notice", "disable"]), status: z.string() })
      .nullable(),
  })
  .openapi("UserDeletion");
export const userDeletedSchema = z
  .object({
    ok: z.literal(true),
    nasAction: z.enum(["none", "notice", "disabled"]),
    followUp: z.boolean(),
  })
  .openapi("UserDeleted");
const followUpSchema = z
  .object({
    userId: z.uuid(),
    username: z.string(),
    deletedAt: z.iso.datetime(),
    nas: nasReference.extend({ action: z.enum(["notice", "disabled"]) }).nullable(),
    identities: z.array(identitySchema),
  })
  .openapi("UserDeletionFollowUp");
const followUpsSchema = z
  .object({ items: z.array(followUpSchema) })
  .openapi("UserDeletionFollowUps");

const activeAdmin = {
  kind: "PERSON",
  status: "ACTIVE",
  mfaRecoveryRequired: false,
  roles: { some: { role: { key: "admin" } } },
} as const;
async function lastAdmin(db: Db | Prisma.TransactionClient, id: string) {
  return (
    !!(await db.user.findFirst({ where: { id, ...activeAdmin }, select: { id: true } })) &&
    !(await db.user.findFirst({ where: { id: { not: id }, ...activeAdmin }, select: { id: true } }))
  );
}

async function preview(
  db: Db,
  config: Config,
  id: string,
  actorId: string,
): Promise<z.infer<typeof userDeletionSchema> | null> {
  const now = new Date();
  const live = { revokedAt: null, expiresAt: { gt: now } };
  const user = await db.user.findUnique({
    where: { id, kind: "PERSON" },
    select: {
      id: true,
      username: true,
      displayName: true,
      roles: { select: { role: { select: { label: true } } } },
      identities: { select: { provider: true } },
      ownedApplications: { select: { id: true, slug: true, name: true }, orderBy: { name: "asc" } },
      nasAccount: { select: { username: true, nasUid: true, status: true } },
      _count: {
        select: {
          sessions: { where: { ...live, cliSession: null } },
          cliSessions: { where: { session: live } },
          passkeys: true,
          apiTokens: { where: live },
          accessTokens: {
            where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          },
          pushSubscriptions: true,
          announcements: true,
        },
      },
    },
  });
  if (!user) return null;
  const { roles, identities, ownedApplications, nasAccount, _count, ...profile } = user;
  const { pushSubscriptions, ...counts } = _count;
  return {
    user: { ...profile, kind: "PERSON" },
    self: id === actorId,
    lastAdmin: await lastAdmin(db, id),
    ...counts,
    pushDevices: pushSubscriptions,
    apps: ownedApplications,
    roles: roles.map((row) => row.role.label),
    signInLinks: identities.map((row) => row.provider),
    nas: nasAccount
      ? {
          username: nasAccount.username,
          uid: nasAccount.nasUid,
          status: nasAccount.status,
          action: config.NAS_USER_DELETION,
        }
      : null,
  };
}

type Phase = { kind: "verify"; uid: number; version: number } | { kind: "initial" };
type Result =
  | Exclude<Phase, { kind: "initial" }>
  | { kind: "deleted"; data: z.infer<typeof userDeletedSchema> }
  | { kind: "refused"; error: string }
  | { kind: "missing" };
const refused = (error: string): Result => ({ kind: "refused", error });

/** No network calls under a database lock. After DSM, repeat all permission and ownership
 * checks under the same locks and require a completed reconciliation for this exact UID. */
async function write(
  db: Db,
  config: Config,
  auth: Authenticated,
  id: string,
  phase: Phase,
  canSync: boolean,
): Promise<Result> {
  const actorId = auth.user.id;
  return db.$transaction(
    async (tx): Promise<Result> => {
      const [lock] = await tx.$queryRaw<
        { locked: boolean }[]
      >`SELECT pg_try_advisory_xact_lock(hashtextextended(${"nas-account:" + id},0)) AS locked`;
      if (!lock?.locked) return refused("nas_sync_busy");
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({
        where: { id, kind: "PERSON" },
        select: {
          username: true,
          nasTier: true,
          nasAccount: true,
          identities: { select: { provider: true, providerUserId: true, username: true } },
          cliSessions: { select: { grantId: true } },
          _count: { select: { ownedApplications: true } },
        },
      });
      if (!target) return { kind: "missing" };
      if (id === actorId) return refused("cannot_delete_self");
      if (await lastAdmin(tx, id)) return refused("last_admin");
      const actor = await tx.session.findFirst({
        where: {
          id: auth.sessionId,
          userId: actorId,
          revokedAt: null,
          strongVerified: true,
          recoveryOnly: false,
          expiresAt: { gt: new Date() },
          user: activeAdmin,
        },
        select: { verifiedAt: true },
      });
      if (!actor || !isRecentSignIn(actor.verifiedAt)) return refused("deletion_conflict");
      if (target._count.ownedApplications) return refused("apps_owned");
      const nas = target.nasAccount;
      if (nas?.leaseUntil && nas.leaseUntil > new Date()) return refused("nas_sync_busy");
      if (phase.kind === "verify") {
        if (
          !nas ||
          nas.nasUid !== phase.uid ||
          nas.version <= phase.version ||
          target.nasTier !== null ||
          nas.leaseToken ||
          nas.status !== "DISABLED" ||
          nas.errorCode ||
          !nas.verifiedAt
        )
          return refused("nas_disable_failed");
      } else if (nas && config.NAS_USER_DELETION === "disable") {
        if (nas.nasUid === null) return refused("nas_identity_unverified");
        if (!canSync) return refused("nas_disable_failed");
        // The existing worker verifies the marker, UID and DSM expiry. Even a previously
        // disabled account needs a fresh check. Leave the revocation in place on failure.
        await tx.user.update({
          where: { id },
          data: { nasTier: null, nasAccessUpdatedAt: new Date() },
        });
        await tx.nasAccount.update({
          where: { userId: id },
          data: { status: "APPLYING", nextAttemptAt: null },
        });
        await tx.auditEvent.create({
          data: {
            actorId,
            action: "user.delete.nas_disable_requested",
            targetType: "user",
            targetId: id,
            outcome: "pending",
          },
        });
        return { kind: "verify", uid: nas.nasUid, version: nas.version };
      }
      const followUp = !!nas || target.identities.length > 0;
      if (followUp)
        await tx.userDeletionFollowUp.create({
          data: {
            userId: id,
            username: target.username,
            nasUsername: nas?.username ?? null,
            nasUid: nas?.nasUid ?? null,
            nasDisabled: phase.kind === "verify",
            identities: target.identities,
          },
        });
      // Without its local identity, an owned GitHub grant would be removed by the next sync.
      // Existing review records suspend reconciliation until an operator handles them.
      const github = target.identities.find((identity) => identity.provider === "GITHUB");
      if (github)
        await tx.githubGrant.updateMany({
          where: { providerUserId: github.providerUserId, state: { not: "revoked" } },
          data: { state: "review" },
        });
      if (nas) await tx.nasAccount.delete({ where: { userId: id } });
      const grants = target.cliSessions.flatMap((row) => (row.grantId ? [row.grantId] : []));
      if (grants.length)
        await tx.oidcArtifact.deleteMany({
          where: {
            OR: [
              { grantId: { in: grants } },
              { kind: { in: ["Grant", "CentralSessionBinding"] }, id: { in: grants } },
            ],
          },
        });
      await tx.oAuthState.deleteMany({ where: { userId: id } });
      // Session, CliSession, personal access tokens, API tokens, MFA and vault rows cascade.
      // PersonalPrefix remains reserved and announcements keep their content.
      await tx.user.delete({ where: { id } });
      const nasAction = !nas ? "none" : phase.kind === "verify" ? "disabled" : "notice";
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "user.delete",
          targetType: "user",
          targetId: id,
          outcome: "success",
          detail: { nasAction, followUp },
        },
      });
      return { kind: "deleted", data: { ok: true, nasAction, followUp } };
    },
    { isolationLevel: "Serializable" },
  );
}

async function remove(db: Db, config: Config, auth: Authenticated, id: string) {
  const runtime = config.NAS_USER_DELETION === "disable" ? await nasRuntime(db, config) : null;
  const first = await write(
    db,
    config,
    auth,
    id,
    { kind: "initial" },
    !!runtime && runtime.NAS_SYNC_ENABLED && nasConfigured(runtime),
  );
  if (first.kind !== "verify") return first;
  try {
    await reconcileNasUser(db, config, id);
  } catch {
    return refused("nas_disable_failed");
  }
  return write(db, config, auth, id, first, false);
}

export function registerUserDeletionRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  const params = z.object({ id: z.uuid() });
  const errors = { 401: json(errorSchema), 403: json(errorSchema), 404: json(errorSchema) };
  const admin = async (c: Parameters<RouteContext["authenticateRequest"]>[0]) => {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (auth.via !== "cookie" || !hasAdminRole(auth))
      return { response: c.json({ error: "forbidden" }, 403) } as const;
    const error = c.req.method === "GET" ? null : adminVerificationError(auth);
    if (error) return { response: c.json({ error }, 403) } as const;
    return { auth };
  };
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/deletion",
      request: { params },
      responses: { 200: json(userDeletionSchema), ...errors },
    }),
    async (c) => {
      const actor = await admin(c);
      if ("response" in actor) return actor.response;
      c.header("Cache-Control", "no-store");
      const data = await preview(db, config, c.req.valid("param").id, actor.auth.user.id);
      return data ? c.json(data, 200) : c.json({ error: "not_found" }, 404);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/delete",
      request: { params },
      responses: { 200: json(userDeletedSchema), ...errors, 409: json(errorSchema) },
    }),
    async (c) => {
      const actor = await admin(c);
      if ("response" in actor) return actor.response;
      const { id } = c.req.valid("param");
      if (id === actor.auth.user.id) return c.json({ error: "cannot_delete_self" }, 409);
      try {
        const result = await remove(db, config, actor.auth, id);
        if (result.kind === "missing") return c.json({ error: "not_found" }, 404);
        if (result.kind === "deleted") return c.json(result.data, 200);
        return c.json(
          { error: result.kind === "refused" ? result.error : "nas_disable_failed" },
          409,
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "deletion_conflict" }, 409);
        throw error;
      }
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/user-deletion-follow-ups",
      description:
        "Oldest 100 unreviewed references. Reviewing a record never changes an external account.",
      responses: { 200: json(followUpsSchema), ...errors },
    }),
    async (c) => {
      const actor = await admin(c);
      if ("response" in actor) return actor.response;
      c.header("Cache-Control", "no-store");
      const rows = await db.userDeletionFollowUp.findMany({
        where: { reviewedAt: null },
        orderBy: [{ deletedAt: "asc" }, { userId: "asc" }],
        take: 100,
      });
      return c.json(
        {
          items: rows.map((row) => ({
            userId: row.userId,
            username: row.username,
            deletedAt: row.deletedAt.toISOString(),
            identities: z.array(identitySchema).parse(row.identities),
            nas: row.nasUsername
              ? {
                  username: row.nasUsername,
                  uid: row.nasUid,
                  action: row.nasDisabled ? ("disabled" as const) : ("notice" as const),
                }
              : null,
          })),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/user-deletion-follow-ups/{id}/resolve",
      request: { params },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const actor = await admin(c);
      if ("response" in actor) return actor.response;
      const { id } = c.req.valid("param");
      const done = await db.$transaction(async (tx) => {
        const changed = await tx.userDeletionFollowUp.updateMany({
          where: { userId: id, reviewedAt: null },
          data: { reviewedAt: new Date(), reviewedById: actor.auth.user.id },
        });
        if (!changed.count) return false;
        await tx.auditEvent.create({
          data: {
            actorId: actor.auth.user.id,
            action: "user.delete.reviewed",
            targetType: "user",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return done ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}
