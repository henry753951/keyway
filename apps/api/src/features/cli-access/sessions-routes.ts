import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { centralSessionBindings } from "../../idp/oidc.ts";
const cliSessionSchema = z
  .object({
    id: z.uuid(),
    deviceLabel: z.string().nullable(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    /** The session this request came from. */
    current: z.boolean(),
  })
  .openapi("CliSession");
const cliSessionListSchema = z
  .object({ items: z.array(cliSessionSchema) })
  .openapi("CliSessionList");
const okSchema = z.object({ ok: z.literal(true) }).openapi("CliSessionRevoked");

/** The fields of one CLI session row the routes need. */
type CliSessionRow = {
  id: string;
  userId: string;
  sessionId: string;
  grantId: string | null;
  deviceLabel: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
};

export function mayManageCliSession(actor: { id: string }, row: Pick<CliSessionRow, "userId">) {
  return row.userId === actor.id;
}

/** A CLI session that is still usable: its central session is neither revoked nor expired. */
const activeSession = (now: Date) => ({ revokedAt: null, expiresAt: { gt: now } });

function itemOf(row: CliSessionRow, currentSessionId: string) {
  return {
    id: row.id,
    deviceLabel: row.deviceLabel,

    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    current: row.sessionId === currentSessionId,
  };
}

async function findManageable(db: Db, id: string, actorId: string, now: Date) {
  const row = await db.cliSession.findFirst({
    where: { id, session: activeSession(now) },
    select: {
      id: true,
      userId: true,
      sessionId: true,
      grantId: true,

      deviceLabel: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
  return row && mayManageCliSession({ id: actorId }, row) ? row : null;
}

export function registerCliSessionRoutes(context: RouteContext): void {
  const { app, db, config, authenticateRequest } = context;
  const idParam = z.object({ id: z.uuid() });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/cli-sessions",
      tags: ["帳號"],
      description: "My active CLI sign-ins, newest first.",
      responses: {
        200: json(cliSessionListSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const rows = await db.cliSession.findMany({
        where: { userId: auth.user.id, session: activeSession(new Date()) },
        select: {
          id: true,
          userId: true,
          sessionId: true,
          grantId: true,

          deviceLabel: true,
          createdAt: true,
          lastUsedAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return c.json({ items: rows.map((row) => itemOf(row, auth.sessionId)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/cli-sessions/{id}/revoke",
      tags: ["帳號"],
      description:
        "Ends one of my CLI sign-ins: its central session, and with it its access and refresh tokens, at once.",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const row = await findManageable(db, c.req.valid("param").id, auth.user.id, new Date());
      if (!row) return c.json({ error: "not_found" }, 404);
      const now = new Date();
      // The grant's own revocation ends the session and its artifacts; the session update is the
      // fallback for a sign-in whose binding has already gone.
      if (row.grantId) await centralSessionBindings(config, db).revokeByGrantId(row.grantId);
      await db.session.updateMany({
        where: { id: row.sessionId, revokedAt: null },
        data: { revokedAt: now },
      });
      await db.auditEvent.create({
        data: {
          actorId: auth.user.id,
          action: "cli.session_revoked",
          targetType: "session",
          targetId: row.sessionId,
          outcome: "success",
          detail: { self: row.sessionId === auth.sessionId },
        },
      });
      return c.json({ ok: true as const }, 200);
    },
  );
}
