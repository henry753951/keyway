import { lockAppOwnerPair } from "../admin/app-access.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { manageableAppsWhere, requireAppAccess } from "../admin/app-access.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { answerChange } from "./change-response.ts";
import { compilable } from "./config-compiler.ts";
import {
  appRouteChangedSchema,
  appRouteInputSchema,
  appRoutesOverviewSchema,
  configInvalidSchema,
  deleteAppRouteSchema,
  routeConflictSchema,
  routeDeletedSchema,
  updateAppRouteSchema,
} from "./contracts.ts";
import { cidrContains as cidrHas, parseCidr } from "./gateway-config.ts";
import { AGENT_ONLINE_MS } from "./probe.ts";
import { commitRemoval, type ChangeResult, type RouteChanges } from "./route-changes.ts";
import type { RouteGuards } from "./route-guards.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import { normalizeInput, routeInclude, routeView } from "./store.ts";
import { ensurePrefix } from "./personal-prefix.ts";
import type { RouteSuffixes } from "./suffixes.ts";
import { gatewaySync } from "./sync.ts";

const idParam = z.object({ id: z.uuid() });

/** The routes themselves: the overview, and creating, changing and deleting a route. */
export function registerRouteCrudRoutes(
  { app, db, config }: RouteContext,
  {
    manager,
    manageableRoute,
    actorOf,
    changes,
    suffixes,
  }: Pick<RouteGuards, "manager" | "manageableRoute" | "actorOf"> & {
    changes: RouteChanges;
    suffixes: RouteSuffixes | null;
  },
): void {
  const publishable = compilable(config);
  const wanConfigured = Boolean(config.GATEWAY_WAN_ENABLED && config.GATEWAY_WAN_ADDRESS);

  const audit = (
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    detail?: Prisma.InputJsonValue,
  ) =>
    tx.auditEvent.create({
      data: {
        actorId,
        action,
        targetType: "app_route",
        targetId,
        outcome: "success",
        ...(detail ? { detail } : {}),
      },
    });

  const changeResponse = (c: Context, result: ChangeResult) => answerChange(c, result, suffixes);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes",
      responses: {
        200: json(appRoutesOverviewSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { auth } = result;
      const [roles, networks, routes, reports] = await Promise.all([
        db.role.findMany({ orderBy: { key: "asc" }, select: { key: true, label: true } }),
        db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" } }),
        db.appRoute.findMany({
          where: { application: manageableAppsWhere(auth) },
          orderBy: { hostnameLabel: "asc" },
          include: routeInclude,
        }),
        db.gatewayAgentReport.findMany({ orderBy: { agentId: "asc" } }),
      ]);
      const now = Date.now();
      return c.json(
        {
          configured: publishable,
          wanAddress: config.GATEWAY_WAN_ADDRESS ?? null,
          wanConfigured,
          allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
          suffix: suffixes?.wan ?? null,
          internalSuffix: suffixes?.internal ?? null,
          infraSuffix: suffixes?.infra ?? null,
          zonesEnabled: !!suffixes?.zones,
          zonesAllowed: !!suffixes?.zones && hasAdminRole(auth),
          namespace: suffixes?.zones ? await ensurePrefix(db, auth.user.id) : "",
          // Only administrators see the list; they are the only ones who may choose from it.
          customHosts: hasAdminRole(auth) ? [...(suffixes?.custom ?? [])] : [],
          roles,
          networks: networks.map((network) => ({
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            routes: routes.filter((route) => {
              const parsed = parseCidr(network.cidr);
              return parsed ? cidrHas(parsed, route.upstreamHost) : false;
            }).length,
          })),
          routes: routes.map((route) => routeView(route, suffixes)),
          gateways: reports.map((report) => ({
            agentId: report.agentId,
            appliedVersion: report.appliedVersion,
            lastSeenAt: report.lastSeenAt.toISOString(),
            lastError: report.lastError,
            certificateNotAfter: report.certificateNotAfter?.toISOString() ?? null,
            online: now - report.lastSeenAt.getTime() < AGENT_ONLINE_MS,
            agentVersion: report.agentVersion,
          })),
          sync: await gatewaySync(
            db,
            routes.map((route) => route.id),
            now,
          ),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes",
      description:
        "Creates the route and its app entry; it takes effect at once (the gateway configuration is compiled in the same transaction). New routes default to the WAN ingress; while WAN is not set up at a gateway, that gateway reports the route as `wan_disabled` instead of refusing anything else.",
      request: { body: json(appRouteInputSchema) },
      responses: {
        200: json(appRouteChangedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        422: json(configInvalidSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const input = normalizeInput(c.req.valid("json"));
      return changeResponse(
        c,
        await changes.create(actorOf(result.auth), result.auth.user.id, input),
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/app-routes/{id}",
      description:
        "Changes the fields sent; the change takes effect at once. With an older `expectedRevision` the save still goes through when nobody changed the same fields since (fields sent unchanged are ignored); otherwise 409 names the fields and who changed them. 422 when the gateway configuration would become invalid; nothing is saved then.",
      request: { params: idParam, body: json(updateAppRouteSchema) },
      responses: {
        200: json(appRouteChangedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(z.union([routeConflictSchema, errorSchema])),
        422: json(configInvalidSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const { id } = c.req.valid("param");
      const { expectedRevision, accessPolicy, ...patch } = c.req.valid("json");
      const existing = await manageableRoute(db, result.auth, id);
      if (!existing) return c.json({ error: "not_found" }, 404);
      return changeResponse(
        c,
        await changes.patch(actorOf(result.auth), id, expectedRevision, {
          ...patch,
          access: accessPolicy,
        }),
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/delete",
      description:
        "Deletes the route and its entry. A linked sign-in app stays (unlinked) unless deleteSso is set; deleting it needs the right to manage that app too. Like every change it takes effect at once.",
      request: { params: idParam, body: json(deleteAppRouteSchema) },
      responses: {
        200: json(routeDeletedSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { deleteSso } = c.req.valid("json");
      const removal = await commitRemoval(db, config, result.auth.user.id, async (tx) => {
        const before = await manageableRoute(tx, result.auth, id);
        if (!before) return { outcome: "not_found" } as const;
        await lockAppOwnerPair(tx, before.applicationId);
        const route = await manageableRoute(tx, result.auth, id);
        if (!route) return { outcome: "not_found" } as const;
        const sso =
          deleteSso && route.ssoApplicationId
            ? await requireAppAccess(tx, config, result.auth, route.ssoApplicationId)
            : null;
        if (deleteSso && route.ssoApplicationId && !sso)
          return { outcome: "sso_not_manageable" } as const;
        await tx.appRoute.delete({ where: { id } });
        // Its sign-in codes, roles and preferences go with the application.
        await deleteApplicationRecord(tx, route.application);
        if (sso) {
          await deleteApplicationRecord(tx, sso);
          await tx.auditEvent.create({
            data: {
              actorId: result.auth.user.id,
              action: "application.delete",
              targetType: "application",
              targetId: sso.id,
              outcome: "success",
              detail: { slug: sso.slug, withRoute: id },
            },
          });
        }
        await audit(tx, result.auth.user.id, "app_route.delete", id, {
          hostname: route.hostnameLabel,
          ownerId: route.application.ownerId,
          ownerRoleId: route.application.ownerRoleId,
          revision: route.revision,
          source: actorOf(result.auth).source,
          ...(route.ssoApplicationId
            ? { ssoApplicationId: route.ssoApplicationId, ssoDeleted: Boolean(sso) }
            : {}),
        });
        return { outcome: "removed", revision: route.revision } as const;
      });
      const outcome = removal.result;
      if (outcome.outcome === "removed")
        return c.json(
          {
            ok: true as const,
            gatewayVersion: removal.configVersion,
            removalPending: removal.removalPending,
            receipt: {
              revision: outcome.revision,
              configVersion: removal.configVersion,
              generation: removal.generation,
            },
          },
          200,
        );
      return outcome.outcome === "not_found"
        ? c.json({ error: "not_found" }, 404)
        : c.json({ error: "sso_not_manageable" }, 403);
    },
  );
}
