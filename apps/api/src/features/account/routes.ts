import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema, sessionSchema, userSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { deviceLabel } from "../../lib/device.ts";
import { forgetPushDevices } from "../notifications/push-devices.ts";
import { tabBarOf, tabBarSchema } from "../tab-bar/tabs.ts";

/** GET /me: the account, plus what the shell paints first (the phone tab bar). */
const meSchema = userSchema.extend({ tabBar: tabBarSchema }).openapi("Me");

/** The signed-in person: profile and active sessions. */
export function registerAccountRoutes({
  app,
  db,
  authenticateRequest,
  clearSessionCookie,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me",
      responses: { 200: json(meSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c, true);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      return c.json(
        {
          id: auth.user.id,
          username: auth.user.username,
          email: auth.user.email,
          displayName: auth.user.displayName,
          status: auth.user.status,
          roles: auth.roles,
          recoveryRequired: auth.recoveryRequired,
          tabBar: tabBarOf(auth.user),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sessions",
      responses: { 200: json(z.array(sessionSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const sessions = await db.session.findMany({
        where: {
          cliSession: null,
          userId: auth.user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          authMethod: true,
          approvedBy: true,
          acceptsSignInRequests: true,
          recoveryOnly: true,
          userAgent: true,
          ipAddress: true,
          createdAt: true,
          expiresAt: true,
        },
      });
      return c.json(
        sessions.flatMap((session) =>
          session.authMethod === "AUTOMATION_KEY"
            ? []
            : [
                {
                  id: session.id,
                  authMethod: session.authMethod,
                  approvedBy: session.approvedBy,
                  acceptsSignInRequests: session.recoveryOnly
                    ? null
                    : session.acceptsSignInRequests,
                  device: deviceLabel(session.userAgent),
                  ipAddress: session.ipAddress,
                  createdAt: session.createdAt.toISOString(),
                  expiresAt: session.expiresAt.toISOString(),
                  current: session.id === auth.sessionId,
                },
              ],
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sessions/revoke-all",
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      await db.$transaction(async (tx) => {
        const ended = await tx.session.findMany({
          where: { userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        await tx.session.updateMany({
          where: { id: { in: ended.map((session) => session.id) }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        // Signed-out devices stop getting this account's pushes.
        await forgetPushDevices(
          tx,
          ended.map((session) => session.id),
        );
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "session.revoke_all",
            targetType: "user",
            targetId: auth.user.id,
            outcome: "success",
          },
        });
      });
      clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sessions/{id}/revoke",
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const id = c.req.valid("param").id;
      const revoked = await db.$transaction(async (tx) => {
        const changed = await tx.session.updateMany({
          where: { id, userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { revokedAt: new Date() },
        });
        if (changed.count !== 1) return false;
        await forgetPushDevices(tx, [id]);
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "session.revoke",
            targetType: "session",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      if (!revoked) return c.json({ error: "not_found" }, 404);
      if (id === auth.sessionId) clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );
}
