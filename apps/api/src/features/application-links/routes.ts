import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { canUseLabServices, requireAppAccess } from "../admin/app-access.ts";
import {
  applicationLinkInputSchema,
  applicationLinkOrderSchema,
  applicationLinkSchema,
  updateApplicationLinkSchema,
} from "./contracts.ts";
import { MAX_LINKS_PER_APP, normalizeLinkUrl } from "./links.ts";

type Tx = Prisma.TransactionClient;

export const linkInclude = {
  orderBy: { position: "asc" },
  include: {
    roles: { include: { role: { select: { key: true } } } },
    icon: {
      select: { presetIcon: true, presetColor: true, presetGlyphColor: true },
    },
  },
} as const;
type LinkRecord = Prisma.ApplicationLinkGetPayload<{ include: (typeof linkInclude)["include"] }>;

type PresetColumns = {
  presetIcon: string | null;
  presetColor: string | null;
  presetGlyphColor?: string | null;
};

/** The 圖示庫 choice an icon was made from, so the picker can show it; null for an image. */
export const iconPresetView = (icon: PresetColumns | null) =>
  icon?.presetIcon
    ? {
        icon: icon.presetIcon,
        color: icon.presetColor,
        glyphColor: icon.presetGlyphColor ?? null,
      }
    : null;

/**
 * A preset without a background, for the chip to draw in place: its glyph and colour (null:
 * the chip's text colour). Null for an image or a preset on a background (shown as an image).
 */
export const iconGlyphView = (icon: PresetColumns | null) =>
  icon?.presetIcon && !icon.presetColor
    ? { icon: icon.presetIcon, color: icon.presetGlyphColor ?? null }
    : null;

export const linkView = (link: LinkRecord) => ({
  id: link.id,
  label: link.label,
  url: link.url,
  roles: link.roles.map((row) => row.role.key),
  iconId: link.iconId,
  iconPreset: iconPresetView(link.icon),
  iconGlyph: iconGlyphView(link.icon),
});

const appParam = z.object({ id: z.uuid() });
const linkParam = z.object({ id: z.uuid(), linkId: z.uuid() });

/** One lock per app, so the link limit and positions stay consistent under concurrent edits. */
const lockLinks = (tx: Tx, applicationId: string) =>
  tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`application-links:${applicationId}`}, 0))::text`;

async function rolesExist(db: Tx | RouteContext["db"], keys: string[]) {
  return !keys.length || (await db.role.count({ where: { key: { in: keys } } })) === keys.length;
}

const roleRows = (keys: string[]) => ({
  create: keys.map((key) => ({ role: { connect: { key } } })),
});

/**
 * Extra addresses of one app (區網, 外部網址, …), managed by whoever may manage the app.
 * Members asking about someone else's app get 404, as everywhere in 應用目錄.
 */
export function registerApplicationLinkRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  async function manager(c: Context, id: string) {
    const auth = await authenticateRequest(c);
    if (!auth) return { status: 401 as const, error: "unauthorized" };
    if (!canUseLabServices(auth)) return { status: 403 as const, error: "forbidden" };
    if (!(await requireAppAccess(db, config, auth, id)))
      return { status: 404 as const, error: "not_found" };
    return { auth };
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps/{id}/links",
      request: { params: appParam },
      responses: {
        200: json(z.array(applicationLinkSchema)),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const access = await manager(c, id);
      if (!("auth" in access)) return c.json({ error: access.error }, access.status);
      const links = await db.applicationLink.findMany({
        where: { applicationId: id },
        ...linkInclude,
      });
      return c.json(links.map(linkView), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/links",
      request: { params: appParam, body: json(applicationLinkInputSchema) },
      responses: {
        201: json(applicationLinkSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const access = await manager(c, id);
      if (!("auth" in access)) return c.json({ error: access.error }, access.status);
      const actorId = access.auth.user.id;
      const input = c.req.valid("json");
      const url = normalizeLinkUrl(input.url);
      if (!url) return c.json({ error: "invalid_link_url" }, 400);
      if (!(await rolesExist(db, input.roles))) return c.json({ error: "unknown_role" }, 400);
      const created = await db.$transaction(async (tx) => {
        await lockLinks(tx, id);
        const existing = await tx.applicationLink.findMany({
          where: { applicationId: id },
          select: { position: true },
        });
        if (existing.length >= MAX_LINKS_PER_APP) return null;
        const link = await tx.applicationLink.create({
          data: {
            applicationId: id,
            label: input.label,
            url,
            position: Math.max(-1, ...existing.map((row) => row.position)) + 1,
            roles: roleRows(input.roles),
          },
          include: linkInclude.include,
        });
        await audit(tx, actorId, "application.link.create", id, { linkId: link.id });
        return link;
      });
      if (!created) return c.json({ error: "too_many_links" }, 409);
      return c.json(linkView(created), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/apps/{id}/links/{linkId}",
      request: { params: linkParam, body: json(updateApplicationLinkSchema) },
      responses: {
        200: json(applicationLinkSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const { id, linkId } = c.req.valid("param");
      const access = await manager(c, id);
      if (!("auth" in access)) return c.json({ error: access.error }, access.status);
      const actorId = access.auth.user.id;
      const input = c.req.valid("json");
      const url = input.url === undefined ? undefined : normalizeLinkUrl(input.url);
      if (url === null) return c.json({ error: "invalid_link_url" }, 400);
      if (input.roles && !(await rolesExist(db, input.roles)))
        return c.json({ error: "unknown_role" }, 400);
      const updated = await db.$transaction(async (tx) => {
        const found = await tx.applicationLink.count({ where: { id: linkId, applicationId: id } });
        if (!found) return null;
        const link = await tx.applicationLink.update({
          where: { id: linkId },
          data: {
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(url !== undefined ? { url } : {}),
            ...(input.roles ? { roles: { deleteMany: {}, ...roleRows(input.roles) } } : {}),
          },
          include: linkInclude.include,
        });
        await audit(tx, actorId, "application.link.update", id, {
          linkId,
          fields: Object.keys(input),
        });
        return link;
      });
      return updated ? c.json(linkView(updated), 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/links/{linkId}/delete",
      request: { params: linkParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const { id, linkId } = c.req.valid("param");
      const access = await manager(c, id);
      if (!("auth" in access)) return c.json({ error: access.error }, access.status);
      const actorId = access.auth.user.id;
      const removed = await db.$transaction(async (tx) => {
        // Read the icon on the deleted row, including any replacement that committed first.
        const [removed] = await tx.$queryRaw<{ iconId: string | null }[]>`
          DELETE FROM "ApplicationLink" WHERE "id" = ${linkId}::uuid
          AND "applicationId" = ${id}::uuid RETURNING "iconId"`;
        if (!removed) return false;
        if (removed.iconId)
          await tx.applicationIconObject.updateMany({
            where: { id: removed.iconId },
            data: { expiresAt: new Date() },
          });
        await audit(tx, actorId, "application.link.delete", id, { linkId });
        return true;
      });
      return removed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/apps/{id}/links/order",
      request: { params: appParam, body: json(applicationLinkOrderSchema) },
      responses: {
        200: json(z.array(applicationLinkSchema)),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const access = await manager(c, id);
      if (!("auth" in access)) return c.json({ error: access.error }, access.status);
      const actorId = access.auth.user.id;
      const { ids } = c.req.valid("json");
      const links = await db.$transaction(async (tx) => {
        await lockLinks(tx, id);
        const current = await tx.applicationLink.findMany({
          where: { applicationId: id },
          select: { id: true },
        });
        // The new order must name every current link exactly once.
        if (
          new Set(ids).size !== ids.length ||
          ids.length !== current.length ||
          !current.every((link) => ids.includes(link.id))
        )
          return null;
        for (const [position, linkId] of ids.entries())
          await tx.applicationLink.update({ where: { id: linkId }, data: { position } });
        await audit(tx, actorId, "application.link.reorder", id, {});
        return tx.applicationLink.findMany({ where: { applicationId: id }, ...linkInclude });
      });
      return links
        ? c.json(links.map(linkView), 200)
        : c.json({ error: "link_order_mismatch" }, 400);
    },
  );
}

function audit(
  tx: Tx,
  actorId: string,
  action: string,
  applicationId: string,
  detail: Prisma.InputJsonObject,
) {
  return tx.auditEvent.create({
    data: {
      actorId,
      action,
      targetType: "application",
      targetId: applicationId,
      outcome: "success",
      detail,
    },
  });
}
