import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import { listNotificationLog, logTopics } from "./log.ts";
import { performAction } from "./act.ts";
import {
  archiveNotifications,
  restoreNotifications,
  archiveRead,
  listInbox,
  markAllRead,
  markRead,
  readCount,
  unreadCount,
  type Viewer,
} from "./inbox.ts";
import {
  logSchema,
  myLogQuery,
  adminLogQuery,
  actResultSchema,
  actSchema,
  categoryBody,
  categoryQuery,
  archivedSchema,
  restoredSchema,
  idParam,
  idsBody,
  inboxQuery,
  inboxSchema,
  pushSubscribedSchema,
  readCountSchema,
  renameDeviceBody,
  saveSettingsSchema,
  settingsSchema,
  subscribeSchema,
  unreadSchema,
} from "./contracts.ts";
import { notificationSettings, saveNotificationSettings } from "./preferences.ts";
import {
  registerPushSubscription,
  removePushSubscription,
  renamePushSubscription,
  sendTestPush,
} from "./push-devices.ts";
import { createPushSender, pushPublicKey } from "./web-push.ts";

/** Inbox, 我的帳號 › 通知 settings, push devices, and the token-only push action endpoint. */
export function registerNotificationRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const sendPush = createPushSender(config);
  const pushEnabled = pushPublicKey(config) !== null;
  async function viewer(c: Context): Promise<Viewer | null> {
    const auth = await authenticateRequest(c);
    return auth ? { userId: auth.user.id, isAdmin: hasAdminRole(auth) } : null;
  }
  // Per address and overall; the action token is the credential, this bounds guessing.
  const actPerClient = LIMITS.notificationAct;
  const actOverall = LIMITS.notificationActAll;
  const tests = LIMITS.notificationTest;
  // Deleting is the viewer's own data; this only bounds a runaway client.
  const archiveLimit = LIMITS.notificationArchive;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/notification-log",
      description:
        "通知紀錄: the caller's own notifications of the last 30 days, newest first, 50 per page, with each channel's result (inbox, push).",
      request: { query: myLogQuery },
      responses: { 200: json(logSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const query = c.req.valid("query");
      const page = await listNotificationLog(db, { ...query, recipientId: me.userId }, me.isAdmin);
      if (!page) return c.json({ error: "invalid_cursor" }, 400);
      return c.json({ ...page, topics: logTopics(me.isAdmin) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/notification-log",
      description:
        "管理主控台 › 通知紀錄: everyone's notifications of the last 30 days, newest first, 50 per page, with each channel's result; filters by recipient, topic and channel combine. Administrators only.",
      request: { query: adminLogQuery },
      responses: {
        200: json(logSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!me.isAdmin) return c.json({ error: "forbidden" }, 403);
      const { recipient, ...query } = c.req.valid("query");
      const page = await listNotificationLog(db, { ...query, recipientId: recipient }, true);
      if (!page) return c.json({ error: "invalid_cursor" }, 400);
      return c.json({ ...page, topics: logTopics(true) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications",
      request: {
        query: inboxQuery,
      },
      responses: { 200: json(inboxSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const query = c.req.valid("query");
      const page = await listInbox(db, me, {
        category: query.category,
        before: query.before,
        archived: query.archived === "true",
        unreadOnly: query.unread === "true",
      });
      if (!page) return c.json({ error: "invalid_cursor" }, 400);
      return c.json(page, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications/unread-count",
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
      method: "post",
      path: "/api/v1/notifications/read",
      request: { body: json(idsBody) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      await markRead(db, me, c.req.valid("json").ids);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/read-all",
      request: { body: json(categoryBody) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      await markAllRead(db, me, c.req.valid("json").category);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications/read-count",
      request: { query: categoryQuery },
      responses: { 200: json(readCountSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ read: await readCount(db, me, c.req.valid("query").category) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/restore",
      description:
        "Restores the caller's own notifications by ID; IDs of other people's notifications are ignored.",
      request: { body: json(idsBody) },
      responses: { 200: json(restoredSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (await overLimit(db, archiveLimit, me.userId))
        return c.json({ error: "rate_limited" }, 429);
      const restored = await restoreNotifications(db, me, c.req.valid("json").ids);
      return c.json({ restored }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/archive",
      description:
        "Archives the caller's own notifications by ID; IDs of other people's notifications are ignored.",
      request: { body: json(idsBody) },
      responses: { 200: json(archivedSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (await overLimit(db, archiveLimit, me.userId))
        return c.json({ error: "rate_limited" }, 429);
      const archived = await archiveNotifications(db, me, c.req.valid("json").ids);
      return c.json({ archived }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/archive-read",
      description: "Archives every read notification the caller sees in the inbox.",
      request: { body: json(categoryBody) },
      responses: { 200: json(archivedSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (await overLimit(db, archiveLimit, me.userId))
        return c.json({ error: "rate_limited" }, 429);
      const archived = await archiveRead(db, me, c.req.valid("json").category);
      return c.json({ archived }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/notification-preferences",
      responses: { 200: json(settingsSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json(await notificationSettings(db, config, me), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/notification-preferences",
      request: { body: json(saveSettingsSchema) },
      responses: { 200: json(settingsSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const result = await saveNotificationSettings(db, me, c.req.valid("json"));
      if (result !== "saved") return c.json({ error: result }, 400);
      return c.json(await notificationSettings(db, config, me), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/push-subscriptions",
      request: { body: json(subscribeSchema) },
      responses: {
        200: json(pushSubscribedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!pushEnabled) return c.json({ error: "push_not_configured" }, 503);
      const input = c.req.valid("json");
      // The sign-in it belongs to, so a prompt this session asked for skips its own devices.
      const result = await registerPushSubscription(db, auth.user.id, {
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        label: input.label,
        sessionId: auth.sessionId,
      });
      if (result === "invalid") return c.json({ error: "invalid_subscription" }, 400);
      if (result === "taken") return c.json({ error: "subscription_taken" }, 409);
      if (result === "too_many") return c.json({ error: "too_many_devices" }, 409);
      return c.json(result, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/me/push-subscriptions/{id}",
      request: { params: idParam, body: json(renameDeviceBody) },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const renamed = await renamePushSubscription(
        db,
        me.userId,
        c.req.valid("param").id,
        c.req.valid("json").label,
      );
      return renamed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/me/push-subscriptions/{id}",
      request: { params: idParam },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      // Removing a device that is already gone is done.
      await removePushSubscription(db, me.userId, c.req.valid("param").id);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/push-subscriptions/{id}/test",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      if (await overLimit(db, tests, `${me.userId}:${id}`))
        return c.json({ error: "rate_limited" }, 429);
      const result = await sendTestPush(db, me.userId, id, sendPush, pushEnabled);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "unavailable") return c.json({ error: "push_unavailable" }, 503);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/act",
      description:
        "A push notification's action button. Authorized only by the one-time token; cookies are ignored.",
      request: { body: json(actSchema) },
      responses: {
        200: json(actResultSchema),
        403: json(actResultSchema),
        409: json(actResultSchema),
        410: json(actResultSchema),
        429: json(actResultSchema),
      },
    }),
    async (c) => {
      const client =
        clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress ?? "direct";
      if ((await overLimit(db, actOverall, "all")) || (await overLimit(db, actPerClient, client)))
        return c.json({ ok: false, error: "rate_limited" }, 429);
      const result = await performAction(db, c.req.valid("json"));
      if (result.ok) return c.json(result, 200);
      return c.json(
        result,
        result.error === "gone" ? 410 : result.error === "forbidden" ? 403 : 409,
      );
    },
  );
}
