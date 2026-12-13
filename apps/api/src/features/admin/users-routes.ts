import { createRoute, z } from "@hono/zod-openapi";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import {
  createUserSchema,
  errorSchema,
  invitedEmailSchema,
  updateUserSchema,
  userPageSchema,
  userSchema,
} from "../../http/contracts.ts";
import { hasAdminRole, normalizedIdentity, removesActiveAdmin } from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, adminVerificationError, isRecentlyVerified } from "../../http/context.ts";
import { requestNasSync } from "../nas/sync.ts";
import { accountActivated, accountRolesChanged, userCreated } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { invitePath, issueInvite } from "../invites/invites.ts";
import { mailInvite } from "../invites/invite-mail.ts";

/** The accounts a list filter matches; every condition must hold. */
export function userListWhere(filter: {
  query?: string | undefined;
  status?: "PENDING" | "ACTIVE" | "DISABLED" | undefined;
  role?: string | undefined;
  passkey?: "yes" | "no" | undefined;
}): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  if (filter.query)
    and.push({
      OR: [
        { displayName: { contains: filter.query, mode: "insensitive" } },
        { username: { contains: filter.query, mode: "insensitive" } },
        { email: { contains: filter.query, mode: "insensitive" } },
      ],
    });
  if (filter.status) and.push({ status: filter.status });
  if (filter.role) and.push({ roles: { some: { role: { key: filter.role } } } });
  if (filter.passkey === "yes") and.push({ passkeys: { some: {} } });
  if (filter.passkey === "no") and.push({ passkeys: { none: {} } });
  return and.length ? { AND: and } : {};
}

/** A total order for each sort, so cursor pages never skip or repeat an account. */
export function userListOrder(
  sort: "newest" | "oldest" | "name",
): Prisma.UserOrderByWithRelationInput[] {
  if (sort === "name") return [{ displayName: "asc" }, { id: "asc" }];
  if (sort === "oldest") return [{ createdAt: "asc" }, { id: "asc" }];
  return [{ createdAt: "desc" }, { id: "desc" }];
}

/** Central accounts: list, create and change status or roles. */
export function registerAdminUserRoutes({
  app,
  db,
  config,
  mailer,
  authenticateRequest,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users",
      description:
        "Accounts, 50 per page. Filters combine; `total` counts every matching account. With `sort=name` or `oldest` the cursor still pages through the same order.",
      request: {
        query: z.object({
          query: z.string().trim().max(100).optional(),
          before: z.uuid().optional(),
          status: z.enum(["PENDING", "ACTIVE", "DISABLED"]).optional(),
          role: z
            .string()
            .regex(/^[a-z][a-z0-9:_-]{0,39}$/)
            .optional(),
          passkey: z.enum(["yes", "no"]).optional(),
          sort: z.enum(["newest", "oldest", "name"]).default("newest"),
        }),
      },
      responses: {
        200: json(userPageSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { query, before, status, role, passkey, sort } = c.req.valid("query");
      if (before && !(await db.user.findUnique({ where: { id: before }, select: { id: true } })))
        return c.json({ error: "invalid_cursor" }, 400);
      const where = userListWhere({ query, status, role, passkey });
      const [users, total] = await Promise.all([
        db.user.findMany({
          where,
          include: { roles: { include: { role: true } }, _count: { select: { passkeys: true } } },
          orderBy: userListOrder(sort),
          take: 51,
          ...(before ? { cursor: { id: before }, skip: 1 } : {}),
        }),
        db.user.count({ where }),
      ]);
      return c.json(
        {
          items: users.slice(0, 50).map((user) => ({
            id: user.id,
            username: user.username,
            email: user.email,
            emailVerified: user.emailVerifiedAt !== null,
            displayName: user.displayName,
            status: user.status,
            nasTier: user.nasTier,
            roles: user.roles.map((row) => row.role.key),
            passkeys: user._count.passkeys,
            createdAt: user.createdAt.toISOString(),
          })),
          nextCursor: users.length > 50 ? users[49]!.id : null,
          total,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(userSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const user = await db.user.findUnique({
        where: { id: c.req.valid("param").id },
        include: { roles: { include: { role: true } } },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          emailVerified: user.emailVerifiedAt !== null,
          displayName: user.displayName,
          status: user.status,
          nasTier: user.nasTier,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users",
      request: { body: json(createUserSchema) },
      responses: {
        201: json(
          userSchema
            .extend({
              /** The invite link to hand over; shown only in this response. */
              inviteLink: z.object({
                url: z.url(),
                expiresAt: z.iso.datetime(),
                emailed: invitedEmailSchema,
              }),
            })
            .openapi("CreatedUser"),
        ),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      const refusal = input.roles.includes("admin") ? adminVerificationError(auth) : null;
      if (refusal) return c.json({ error: refusal }, 403);
      if (input.sendEmail && !mailer) return c.json({ error: "email_not_configured" }, 400);
      const username = normalizedIdentity(input.username);
      if (input.nasTier !== null && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      const email = normalizedIdentity(input.email);
      let created;
      try {
        created = await db.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              username,
              email,
              displayName: input.displayName,
              nasTier: input.nasTier,
              nasAccessUpdatedAt: input.nasTier !== null ? new Date() : null,
              roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
            },
            include: { roles: { include: { role: true } } },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "user.create",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
              detail: { roles: input.roles },
            },
          });
          await notify(tx, userCreated, {
            recipients: await adminRecipients(tx),
            subject: { type: "user", id: user.id },
            actorId: auth.user.id,
            data: { username: user.username, displayName: user.displayName },
            dedupeKey: `membership.user_created:${user.id}`,
          });
          const link = await issueInvite(tx, {
            userId: user.id,
            actorId: auth.user.id,
            purpose: "ACTIVATE",
          });
          return { ...user, link };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "identity_exists" }, 409);
        throw error;
      }
      const url = new URL(invitePath(created.link.token), config.PUBLIC_ORIGIN).href;
      const emailed =
        input.sendEmail && mailer
          ? await mailInvite(db, mailer, {
              userId: created.id,
              actorId: auth.user.id,
              to: created.email,
              displayName: created.displayName,
              url,
              token: created.link.token,
              purpose: "ACTIVATE",
            })
          : null;
      return c.json(
        {
          id: created.id,
          inviteLink: { url, expiresAt: created.link.expiresAt.toISOString(), emailed },
          username: created.username,
          email: created.email,
          displayName: created.displayName,
          status: created.status,
          nasTier: created.nasTier,
          roles: created.roles.map((row) => row.role.key),
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/users/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(updateUserSchema) },
      responses: {
        200: json(userSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      const refusal = input.roles || input.status ? adminVerificationError(auth) : null;
      if (refusal) return c.json({ error: refusal }, 403);
      if (input.nasTier !== undefined && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      try {
        const result = await db.$transaction(
          async (tx) => {
            const current = await tx.user.findUnique({
              where: { id, kind: "PERSON" },
              include: {
                nasAccount: { select: { linkedFingerprint: true, tier: true } },
                roles: { include: { role: true } },
              },
            });
            if (!current) return { kind: "not_found" as const };
            if (input.nasTier !== undefined && input.expectedNasTier !== current.nasTier)
              return { kind: "concurrent_change" as const };
            if (input.nasTier && input.nasTier !== current.nasTier) {
              const linked = current.nasAccount;
              if (linked?.linkedFingerprint && linked.tier !== input.nasTier)
                return { kind: "linked_tier" as const };
            }
            if (input.status === "ACTIVE" && !current.activatedAt)
              return { kind: "not_activated" as const };
            if (input.status === "PENDING" && current.activatedAt)
              return { kind: "already_activated" as const };
            const oldRoles = current.roles.map((row) => row.role.key);
            if (
              input.roles &&
              (!input.expectedRoles ||
                JSON.stringify([...oldRoles].sort()) !==
                  JSON.stringify([...input.expectedRoles].sort()))
            )
              return { kind: "concurrent_change" as const };
            if (
              !current.mfaRecoveryRequired &&
              removesActiveAdmin(current.status, oldRoles, input.status, input.roles)
            ) {
              const activeAdmins = await tx.user.count({
                where: {
                  status: "ACTIVE",
                  mfaRecoveryRequired: false,
                  roles: { some: { role: { key: "admin" } } },
                },
              });
              if (activeAdmins <= 1) return { kind: "last_admin" as const };
            }
            const updated = await tx.user.update({
              where: { id },
              data: {
                ...(input.status ? { status: input.status } : {}),
                ...(input.nasTier !== undefined
                  ? { nasTier: input.nasTier, nasAccessUpdatedAt: new Date() }
                  : {}),
                ...(input.roles
                  ? {
                      roles: {
                        deleteMany: {
                          roleId: {
                            in: current.roles
                              .filter((row) => ["member", "admin"].includes(row.role.key))
                              .map((row) => row.roleId),
                          },
                        },
                        create: input.roles.map((key) => ({ role: { connect: { key } } })),
                      },
                    }
                  : {}),
              },
              include: { roles: { include: { role: true } } },
            });
            await tx.session.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "user.update",
                targetType: "user",
                targetId: id,
                outcome: "success",
                detail: {
                  oldStatus: current.status,
                  newStatus: updated.status,
                  oldRoles,
                  newRoles: updated.roles.map((row) => row.role.key),
                  oldNasTier: current.nasTier,
                  newNasTier: updated.nasTier,
                },
              },
            });
            const labels = new Map(
              [...current.roles, ...updated.roles].map((row) => [row.role.key, row.role.label]),
            );
            const newRoles = updated.roles.map((row) => row.role.key);
            const added = newRoles.filter((key) => !oldRoles.includes(key));
            const removed = oldRoles.filter((key) => !newRoles.includes(key));
            const changedAt = Date.now();
            if (added.length || removed.length)
              await notify(tx, accountRolesChanged, {
                recipients: [id],
                subject: { type: "user", id },
                actorId: auth.user.id,
                data: {
                  added: added.map((key) => labels.get(key) ?? key),
                  removed: removed.map((key) => labels.get(key) ?? key),
                },
                dedupeKey: `account.roles_changed:${id}:${changedAt}`,
              });
            if (current.status === "DISABLED" && updated.status === "ACTIVE")
              await notify(tx, accountActivated, {
                recipients: [id],
                subject: { type: "user", id },
                actorId: auth.user.id,
                data: { by: "admin" },
                dedupeKey: `account.activated:${id}:${changedAt}`,
              });
            return { kind: "updated" as const, user: updated };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.kind === "linked_tier") return c.json({ error: "nas_linked_tier_fixed" }, 409);
        if (result.kind === "concurrent_change") return c.json({ error: "concurrent_change" }, 409);
        if (result.kind === "not_activated") return c.json({ error: "not_activated" }, 400);
        if (result.kind === "already_activated") return c.json({ error: "already_activated" }, 400);
        if (result.kind === "last_admin") return c.json({ error: "last_admin" }, 409);
        const user = result.user;
        requestNasSync();
        return c.json(
          {
            id: user.id,
            username: user.username,
            email: user.email,
            emailVerified: user.emailVerifiedAt !== null,
            displayName: user.displayName,
            status: user.status,
            nasTier: user.nasTier,
            roles: user.roles.map((row) => row.role.key),
          },
          200,
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "concurrent_change" }, 409);
        throw error;
      }
    },
  );
}
