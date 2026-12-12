import { createRoute, z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import { auditSchema, errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

const actionPattern = /^[a-z][a-z0-9_.:-]{0,79}$/;

export type AuditFilter = {
  /** An account that acted; `system` for events without one. */
  actor?: string | undefined;
  /** An action key or a dotted prefix: `auth` matches `auth.passkey` and `auth.email.send`. */
  action?: string | undefined;
  targetType?: string | undefined;
  targetId?: string | undefined;
  /** Events an account did or that were done to it (a member's 活動 tab). */
  subject?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
};

/** The events a filter matches; every given condition must hold. */
export function auditWhere(filter: AuditFilter): Prisma.AuditEventWhereInput {
  const and: Prisma.AuditEventWhereInput[] = [];
  if (filter.actor === "system") and.push({ actorId: null });
  else if (filter.actor) and.push({ actorId: filter.actor });
  if (filter.action)
    and.push({
      OR: [{ action: filter.action }, { action: { startsWith: `${filter.action}.` } }],
    });
  if (filter.targetType) and.push({ targetType: filter.targetType });
  if (filter.targetId) and.push({ targetId: filter.targetId });
  if (filter.subject) and.push({ OR: [{ actorId: filter.subject }, { targetId: filter.subject }] });
  if (filter.from || filter.to)
    and.push({
      createdAt: {
        ...(filter.from ? { gte: filter.from } : {}),
        ...(filter.to ? { lt: filter.to } : {}),
      },
    });
  return and.length ? { AND: and } : {};
}

/** Audit events, newest first, optionally filtered. */
export function registerAdminAuditRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/audit",
      description:
        "Audit events, newest first, 50 per page (51 returned when more exist). Filters combine. `action` matches the key or any key under it (`auth` matches `auth.passkey`); `actor=system` matches events without an actor; `from` is inclusive and `to` exclusive.",
      request: {
        query: z.object({
          before: z.uuid().optional(),
          actor: z.union([z.uuid(), z.literal("system")]).optional(),
          action: z.string().regex(actionPattern).optional(),
          targetType: z
            .string()
            .regex(/^[a-z][a-z0-9_-]{0,39}$/)
            .optional(),
          targetId: z.string().min(1).max(200).optional(),
          subject: z.uuid().optional(),
          from: z.iso.datetime().optional(),
          to: z.iso.datetime().optional(),
        }),
      },
      responses: {
        200: json(z.array(auditSchema)),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { before, from, to, ...rest } = c.req.valid("query");
      if (from && to && Date.parse(from) >= Date.parse(to))
        return c.json({ error: "invalid_range" }, 400);
      if (
        before &&
        !(await db.auditEvent.findUnique({ where: { id: before }, select: { id: true } }))
      )
        return c.json({ error: "invalid_cursor" }, 400);
      const rows = await db.auditEvent.findMany({
        where: auditWhere({
          ...rest,
          ...(from ? { from: new Date(from) } : {}),
          ...(to ? { to: new Date(to) } : {}),
        }),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      const actors = await db.user.findMany({
        where: { id: { in: rows.flatMap((event) => (event.actorId ? [event.actorId] : [])) } },
        select: { id: true, displayName: true },
      });
      const actorNames = new Map(actors.map((actor) => [actor.id, actor.displayName]));
      return c.json(
        rows.map((event) => ({
          id: event.id,
          actorId: event.actorId,
          actorName: event.actorId ? (actorNames.get(event.actorId) ?? null) : null,
          action: event.action,
          targetType: event.targetType,
          targetId: event.targetId,
          outcome: event.outcome,
          createdAt: event.createdAt.toISOString(),
        })),
        200,
      );
    },
  );
}
