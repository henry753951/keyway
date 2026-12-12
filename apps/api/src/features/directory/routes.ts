import { createRoute, z } from "@hono/zod-openapi";
import {
  directoryAppSchema,
  errorSchema,
  favoriteAppSchema,
  okSchema,
} from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { directoryWhere } from "./access.ts";
import { flushOpened, recordOpened } from "./opened.ts";
import { appSection, listOwner, ownerRoleView, ownerView } from "./sections.ts";
import { linkVisible } from "../application-links/links.ts";
import { linkInclude, linkView } from "../application-links/routes.ts";

const directorySettingsSchema = z
  .object({ showRecent: z.boolean() })
  .strict()
  .openapi("DirectorySettings");

/** Entries visible to the signed-in person; SSO checks its own access rules. */
export function registerDirectoryRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/directory-settings",
      responses: { 200: json(directorySettingsSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      return c.json({ showRecent: auth.user.showRecentApps }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/directory-settings",
      request: { body: json(directorySettingsSchema) },
      responses: {
        200: json(directorySettingsSchema),
        400: json(errorSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { showRecent } = c.req.valid("json");
      await db.user.update({ where: { id: auth.user.id }, data: { showRecentApps: showRecent } });
      return c.json({ showRecent }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps",
      responses: { 200: json(z.array(directoryAppSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      await flushOpened(db, auth.user.id);
      const apps = await db.application.findMany({
        where: await directoryWhere(db, auth.user, auth.roles),
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: {
          preferences: { where: { userId: auth.user.id } },
          links: linkInclude,
          owner: ownerView,
          ownerRole: ownerRoleView,
        },
      });
      return c.json(
        apps.map(
          ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            preferences,
            maintenanceReason,
            maintenanceAlternativeUrl,
            iconId,
            links,
            owner,
            ownerRole,
            sortOrder,
          }) => ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            favorite: preferences[0]?.favorite ?? false,
            lastOpenedAt: preferences[0]?.lastOpenedAt?.toISOString() ?? null,
            iconId,
            links: links
              .map(linkView)
              .filter((link) => linkVisible(link.roles, auth.roles))
              .map((link) => ({
                id: link.id,
                label: link.label,
                url: link.url,
                iconId: link.iconId,
                iconGlyph: link.iconGlyph,
              })),
            section: appSection({ category, owner, ownerRole }),
            sortOrder,
            owner: listOwner({ owner, ownerRole }),
            maintenance:
              maintenanceReason === null
                ? null
                : {
                    reason: maintenanceReason,
                    alternativeUrl: maintenanceAlternativeUrl,
                  },
          }),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/apps/{id}/favorite",
      request: { params: z.object({ id: z.uuid() }), body: json(favoriteAppSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const applicationId = c.req.valid("param").id;
      const visible = await db.application.findFirst({
        where: {
          id: applicationId,
          ...(await directoryWhere(db, auth.user, auth.roles)),
        },
        select: { id: true },
      });
      if (!visible) return c.json({ error: "not_found" }, 404);
      const { favorite } = c.req.valid("json");
      await db.applicationPreference.upsert({
        where: { userId_applicationId: { userId: auth.user.id, applicationId } },
        create: { userId: auth.user.id, applicationId, favorite },
        update: { favorite },
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/apps/{id}/opened",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const applicationId = c.req.valid("param").id;
      const visible = await db.application.findFirst({
        where: {
          id: applicationId,
          ...(await directoryWhere(db, auth.user, auth.roles)),
        },
        select: { id: true },
      });
      if (!visible) return c.json({ error: "not_found" }, 404);
      recordOpened(auth.user.id, applicationId);
      return c.json({ ok: true as const }, 200);
    },
  );
}
