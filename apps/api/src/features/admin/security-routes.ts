import { isTransactionWriteConflict } from "../../lib/db.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema, resetMfaSchema, userSecuritySchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { adminVerificationError, json } from "../../http/context.ts";
import { mfaChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { hasAdminRole } from "../../lib/security.ts";

const idParam = z.object({ id: z.uuid() });

/**
 * An administrator's view of someone's sign-in methods, and resetting their authenticator.
 * Administrators can reset but never read the factors themselves.
 */
export function registerAdminSecurityRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/security",
      request: { params: idParam },
      responses: {
        200: json(userSecuritySchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const user = await db.user.findUnique({
        where: { id },
        include: {
          totp: true,
          identities: { select: { provider: true } },
          _count: {
            select: {
              passkeys: true,
              recoveryCodes: { where: { usedAt: null } },
              sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } },
            },
          },
        },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      const totpEnabled = Boolean(user.totp?.confirmedAt);
      return c.json(
        {
          totpEnabled,
          recoveryCodesRemaining: totpEnabled ? user._count.recoveryCodes : 0,
          passkeys: user._count.passkeys,
          identities: user.identities.map((row) =>
            row.provider === "GITHUB" ? ("github" as const) : ("discord" as const),
          ),
          activeSessions: user._count.sessions,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/mfa/reset",
      request: { params: idParam, body: json(resetMfaSchema) },
      responses: {
        200: json(okSchema),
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
      const { id } = c.req.valid("param");
      const refusal = adminVerificationError(auth);
      if (refusal) return c.json({ error: refusal }, 403);
      const { reason } = c.req.valid("json");
      // Persist recovery state atomically with credential/session revocation.
      const target = await db
        .$transaction(
          async (tx) => {
            const user = await tx.user.findUnique({
              where: { id },
              include: { roles: { include: { role: true } } },
            });
            if (!user) return null;
            if (
              user.status === "ACTIVE" &&
              !user.mfaRecoveryRequired &&
              user.roles.some((row) => row.role.key === "admin")
            ) {
              const backup = await tx.user.findFirst({
                where: {
                  id: { not: id },
                  status: "ACTIVE",
                  mfaRecoveryRequired: false,
                  roles: { some: { role: { key: "admin" } } },
                },
                select: { id: true },
              });
              if (!backup) return "last_admin" as const;
            }
            await tx.user.update({ where: { id }, data: { mfaRecoveryRequired: true } });
            await tx.totpCredential.deleteMany({ where: { userId: id } });
            await tx.recoveryCode.deleteMany({ where: { userId: id } });
            await tx.mfaChallenge.deleteMany({ where: { userId: id } });
            await tx.session.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "admin.mfa.reset",
                targetType: "user",
                targetId: id,
                outcome: "success",
                detail: { reason },
              },
            });
            // Security notices cannot be turned off.
            await notify(tx, mfaChanged, {
              recipients: [id],
              subject: { type: "user", id },
              actorId: auth.user.id,
              data: { change: "admin_reset", reason },
              dedupeKey: `security.mfa_changed:admin_reset:${id}:${Date.now()}`,
            });
            return user;
          },
          { isolationLevel: "Serializable" },
        )
        .catch((error) => {
          if (isTransactionWriteConflict(error)) return "concurrent_change" as const;
          throw error;
        });
      if (typeof target === "string") return c.json({ error: target }, 409);
      if (!target) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const }, 200);
    },
  );
}
