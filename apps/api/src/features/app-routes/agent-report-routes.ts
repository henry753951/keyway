import { createRoute } from "@hono/zod-openapi";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { gatewayAgentUnhealthy } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { agentReportSchema } from "./contracts.ts";
import type { RouteGuards } from "./route-guards.ts";

// A replaced agent pod stops reporting; its row goes once a healthy agent has reported for an hour.
const AGENT_REPORT_RETENTION_MS = 60 * 60 * 1000;

/** The gateway agents' heartbeat: applied version, errors and certificate expiry. */
export function registerAgentReportRoutes(
  { app, db }: RouteContext,
  { agentAllowed }: Pick<RouteGuards, "agentAllowed">,
): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway-agent/report",
      request: { body: json(agentReportSchema) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
      const report = c.req.valid("json");
      const data = {
        appliedVersion: report.appliedVersion,
        ...(report.agentVersion !== undefined && { agentVersion: report.agentVersion }),
        lastSeenAt: new Date(),
        lastError: report.error,
        routeErrors: report.routeErrors ?? [],
        certificateNotAfter: report.certificateNotAfter
          ? new Date(report.certificateNotAfter)
          : null,
      };
      const previous =
        report.error === null
          ? null
          : await db.gatewayAgentReport.findUnique({
              where: { agentId: report.agentId },
              select: { lastError: true },
            });
      await db.gatewayAgentReport.upsert({
        where: { agentId: report.agentId },
        create: { agentId: report.agentId, ...data },
        update: data,
      });
      // Two failing heartbeats in a row; administrators hear about an agent once a day.
      if (report.error !== null && previous?.lastError)
        await notify(db, gatewayAgentUnhealthy, {
          recipients: await adminRecipients(db),
          subject: { type: "gateway_agent", id: report.agentId },
          data: { agentId: report.agentId, error: report.error },
          dedupeKey: `system.gateway_agent_unhealthy:${report.agentId}:${data.lastSeenAt.toISOString().slice(0, 10)}`,
        });
      // Unhealthy heartbeats retain diagnostics; age alone never identifies a retired replica.
      if (report.error === null && report.appliedVersion !== null) {
        // Check age in DELETE itself so a concurrently refreshed heartbeat survives cleanup.
        await db.gatewayAgentReport.deleteMany({
          where: {
            agentId: { not: report.agentId },
            lastSeenAt: { lt: new Date(data.lastSeenAt.getTime() - AGENT_REPORT_RETENTION_MS) },
          },
        });
      }
      return c.json({ ok: true as const }, 200);
    },
  );
}
