import { createRoute, z } from "@hono/zod-openapi";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { manageableAppsWhere } from "../admin/app-access.ts";
import { compilable } from "./config-compiler.ts";
import {
  appRouteLeaseSchema,
  routeGoneSchema,
  publishSchema,
  publishedSchema,
} from "./contracts.ts";
import { goneReason, TEMPORARY_LEASE_MS } from "./leases.ts";
import { reconcileConfig } from "./route-changes.ts";
import type { RouteGuards } from "./route-guards.ts";
import { latestPublished } from "./store.ts";

const idParam = z.object({ id: z.uuid() });

export function registerLeaseRoutes(
  { app, db, config }: RouteContext,
  { manager, manageableRoute }: Pick<RouteGuards, "manager" | "manageableRoute">,
): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/heartbeat",
      description: `Keeps a leased route alive and records when its computer was last seen. A TEMPORARY lease is extended to ${TEMPORARY_LEASE_MS / 1000} s from now. 410 means the route was deleted (on the web, by a CLI, or because its lease expired), so the caller must stop rather than create it again; 409 not_leased means it is no longer leased.`,
      request: { params: idParam },
      responses: {
        200: json(appRouteLeaseSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        410: json(routeGoneSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const route = await manageableRoute(db, result.auth, id);
      if (!route) {
        const reason = await goneReason(db, id, {
          userId: result.auth.user.id,
          isAdmin: hasAdminRole(result.auth),
        });
        return reason
          ? c.json({ error: "route_deleted" as const, reason }, 410)
          : c.json({ error: "not_found" }, 404);
      }
      if (!route.leaseKind) return c.json({ error: "not_leased" }, 409);
      const now = new Date();
      // Conditional, so a heartbeat never revives a lease that expired a moment ago.
      const [fresh] = await db.appRoute.updateManyAndReturn({
        select: { leaseExpiresAt: true, lastSeenAt: true, leaseDevice: true },
        where: {
          id,
          leaseKind: route.leaseKind,
          application: manageableAppsWhere(result.auth),
          ...(route.leaseKind === "TEMPORARY" ? { leaseExpiresAt: { gte: now } } : {}),
        },
        data: {
          lastSeenAt: now,
          ...(route.leaseKind === "TEMPORARY"
            ? { leaseExpiresAt: new Date(now.getTime() + TEMPORARY_LEASE_MS) }
            : {}),
        },
      });
      if (!fresh)
        return c.json({ error: "route_deleted" as const, reason: "lease_expired" as const }, 410);
      return c.json(
        {
          kind: route.leaseKind,
          expiresAt: fresh.leaseExpiresAt?.toISOString() ?? null,
          lastSeenAt: fresh.lastSeenAt?.toISOString() ?? null,
          device: fresh.leaseDevice,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/publish",
      deprecated: true,
      description:
        "Deprecated no-op, kept so older CLIs keep working: every route change takes effect when it is saved. Answers with the current configuration version (compiling first when a deployment setting changed).",
      request: { body: json(publishSchema) },
      responses: {
        200: json(publishedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!compilable(config)) return c.json({ error: "gateway_not_configured" }, 400);
      await reconcileConfig(db, config);
      const latest = await latestPublished(db);
      return c.json(
        { version: latest?.version ?? 0, routes: latest?.config.routes.length ?? 0 },
        200,
      );
    },
  );
}
