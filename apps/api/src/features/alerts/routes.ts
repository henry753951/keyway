import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { listActiveAlerts } from "./active.ts";
import { receiveAlerts } from "./receive.ts";
import { webhookSchema } from "./webhook.ts";

export const ALERTS_PATH = "/api/v1/internal/alerts";

const digest = (value: string) => createHash("sha256").update(value).digest();

const activeSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        severity: z.enum(["critical", "warning"]),
        title: z.string(),
        summary: z.string(),
        count: z.number().int(),
        since: z.iso.datetime(),
      }),
    ),
  })
  .openapi("ActiveAlerts");

const resultSchema = z
  .object({ received: z.number().int(), ignored: z.number().int(), notified: z.number().int() })
  .openapi("AlertWebhookResult");

/**
 * Alertmanager's webhook receiver (系統告警). Its own bearer secret, accepted on this path
 * only; the payload is parsed after authentication, so an unauthenticated caller learns
 * nothing about the format.
 */
export function registerAlertRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  app.openapi(
    createRoute({
      method: "post",
      path: ALERTS_PATH,
      description:
        "Alertmanager webhook (version 4). Requires `Authorization: Bearer ALERTMANAGER_WEBHOOK_TOKEN`; 404 when no token is configured. Warning and critical alerts are remembered for 需要處理; a critical alert that starts firing becomes a 系統告警 notification for administrators, and its resolve updates that notification in place.",
      responses: {
        200: json(resultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        413: json(errorSchema),
      },
    }),
    async (c) => {
      const token = config.ALERTMANAGER_WEBHOOK_TOKEN;
      if (!token) return c.json({ error: "not_found" }, 404);
      const header = c.req.header("authorization") ?? "";
      if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(token)))
        return c.json({ error: "unauthorized" }, 401);
      if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json"))
        return c.json({ error: "invalid_payload" }, 400);
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "invalid_payload" }, 400);
      }
      const payload = webhookSchema.safeParse(body);
      if (!payload.success) return c.json({ error: "invalid_payload" }, 400);
      return c.json(await receiveAlerts(db, payload.data), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/alerts/active",
      description:
        "Alert groups with a warning or critical alert still firing, from the alert state; administrators only.",
      responses: {
        200: json(activeSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      return c.json({ items: await listActiveAlerts(db) }, 200);
    },
  );
}
