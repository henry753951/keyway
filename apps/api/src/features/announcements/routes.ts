import { createRoute } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  announcementTags as tags,
  createdSchema,
  createSchema,
  deletionSchema,
  detailSchema,
  idParam,
  listQuery,
  listSchema,
  markedSchema,
  optionsSchema,
  rateLimitedSchema,
  reachBody,
  reachSchema,
  unreadSchema,
  updateSchema,
} from "./contracts.ts";
import { unsafeLink } from "./markdown.ts";
import {
  announcementDetail,
  audienceOptions,
  audienceReach,
  canPost,
  checkAudience,
  deleteAnnouncement,
  deletionImpact,
  editAnnouncement,
  listAnnouncements,
  markRead,
  postAnnouncement,
  postLimits,
  unreadCount,
  type Viewer,
} from "./service.ts";

const errors = { 400: json(errorSchema), 401: json(errorSchema) };

/** A body or a time the API refuses before touching the database, or null. */
function contentProblem(input: {
  body?: string | undefined;
  expiresAt?: string | null | undefined;
}): string | null {
  if (input.body !== undefined && unsafeLink(input.body)) return "invalid_link";
  if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now()) return "expiry_in_past";
  return null;
}

/**
 * 公告 under /api/v1/announcements: list, one announcement, post, edit, delete, read state, and
 * the picker's roles and people. Every check is here on the server.
 */
export function registerAnnouncementRoutes({
  app,
  db,
  authenticateRequest,
  mailer,
}: RouteContext): void {
  async function viewer(c: Context): Promise<Viewer | null> {
    const auth = await authenticateRequest(c);
    return auth
      ? { userId: auth.user.id, roleKeys: auth.roles, isAdmin: hasAdminRole(auth) }
      : null;
  }

  app.openapi(
    createRoute({
      tags,
      method: "get",
      path: "/api/v1/announcements",
      description:
        "Announcements one may read, pinned first and then newest first (at most 200). `status=expired` lists the expired ones.",
      request: { query: listQuery },
      responses: { 200: json(listSchema), ...errors },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json(await listAnnouncements(db, me, c.req.valid("query").status ?? "current"), 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "get",
      path: "/api/v1/announcements/unread-count",
      responses: { 200: json(unreadSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ unread: await unreadCount(db, me) }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "get",
      path: "/api/v1/announcements/options",
      description: "Roles and people one may address, and what this poster may choose.",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const options = await audienceOptions(db);
      return c.json(
        {
          ...options,
          poster: {
            canPost: true,
            emailConfigured: Boolean(mailer),
            canPin: me.isAdmin,
            canAddressAll: me.isAdmin,
            hourlyLimit: me.isAdmin ? postLimits.admin.hour.limit : null,
            dailyLimit: me.isAdmin ? postLimits.admin.day.limit : postLimits.member.day.limit,
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "post",
      path: "/api/v1/announcements/reach",
      description: "How many people an audience reaches, and how many of them turned push off.",
      request: { body: json(reachBody) },
      responses: { 200: json(reachSchema), ...errors, 403: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const { audience } = c.req.valid("json");
      const problem = await checkAudience(db, audience);
      if (problem && problem !== "audience_empty") return c.json({ error: problem }, 400);
      return c.json(await audienceReach(db, me.userId, audience), 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "post",
      path: "/api/v1/announcements",
      description:
        "Posts to the inbox, optionally pushes and queues individual email when `forceEmail` is selected and mail is configured. Members post 5 a day each and 60 a day together. Administrators post 10 an hour and 30 a day each. Only administrators can pin or address everyone. A 429 carries Retry-After.",
      request: { body: json(createSchema) },
      responses: {
        201: json(createdSchema),
        ...errors,
        403: json(errorSchema),
        429: json(rateLimitedSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      if (input.pinned && !me.isAdmin) return c.json({ error: "pin_admin_only" }, 403);
      if (input.audience.all && !me.isAdmin)
        return c.json({ error: "audience_all_admin_only" }, 403);
      if (input.forceEmail && !mailer) return c.json({ error: "email_not_configured" }, 400);
      const problem = contentProblem(input) ?? (await checkAudience(db, input.audience));
      if (problem) return c.json({ error: problem }, 400);
      const result = await postAnnouncement(db, me, input);
      if (!result.ok) {
        const seconds = Math.max(1, Math.ceil((result.retryAt.getTime() - Date.now()) / 1000));
        c.header("Retry-After", String(seconds));
        return c.json(
          {
            error: "rate_limited" as const,
            scope: result.scope,
            limit: result.limit,
            retryAt: result.retryAt.toISOString(),
          },
          429,
        );
      }
      return c.json({ id: result.id, recipients: result.recipients }, 201);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "get",
      path: "/api/v1/announcements/{id}",
      request: { params: idParam },
      responses: { 200: json(detailSchema), ...errors, 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const found = await announcementDetail(db, me, c.req.valid("param").id);
      if (!found) return c.json({ error: "not_found" }, 404);
      return c.json(found, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "patch",
      path: "/api/v1/announcements/{id}",
      description:
        "The author edits the text, category, maintenance window, expiry and (administrators) the pin. The audience and push are fixed once posted; nobody is notified again.",
      request: { params: idParam, body: json(updateSchema) },
      responses: { 200: json(okSchema), ...errors, 403: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const patch = c.req.valid("json");
      if (patch.pinned && !me.isAdmin) return c.json({ error: "pin_admin_only" }, 403);
      const problem = contentProblem(patch);
      if (problem) return c.json({ error: problem }, 400);
      const result = await editAnnouncement(db, me, c.req.valid("param").id, patch);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "get",
      path: "/api/v1/announcements/{id}/deletion",
      description: "What deleting takes with it (recipients' inbox items, unsent pushes).",
      request: { params: idParam },
      responses: {
        200: json(deletionSchema),
        ...errors,
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const impact = await deletionImpact(db, me, c.req.valid("param").id);
      if (impact === "not_found") return c.json({ error: "not_found" }, 404);
      if (impact === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json(impact, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "delete",
      path: "/api/v1/announcements/{id}",
      description:
        "The author or an administrator deletes it, with its inbox items. Never refused otherwise.",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors, 403: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const result = await deleteAnnouncement(db, me, c.req.valid("param").id);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "post",
      path: "/api/v1/announcements/{id}/read",
      description: "Marks it read (and its inbox item).",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors, 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const marked = await markRead(db, me, [c.req.valid("param").id]);
      if (!marked) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags,
      method: "post",
      path: "/api/v1/announcements/read-all",
      description: "Marks every unread announcement read (and their inbox items).",
      responses: { 200: json(markedSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ marked: await markRead(db, me, null) }, 200);
    },
  );
}
