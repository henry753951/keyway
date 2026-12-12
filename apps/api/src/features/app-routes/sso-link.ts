import { hasAdminRole } from "../../lib/security.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import {
  lockAppOwnerPair,
  lockApplications,
  sameOwner,
  ownerRoleKey,
  canManageApp,
  canUseLabServices,
  isReservedApp,
  manageableAppsWhere,
  requireAppAccess,
} from "../admin/app-access.ts";
import { routeSsoLinkSchema } from "./contracts.ts";

/**
 * A route and the OIDC/SAML app its service signs people in with are one catalog entry: the
 * route keeps its own app (address, listing, who sees it) and links the sign-in app, which keeps
 * its client, credentials and sign-in roles. The linked app is never listed on its own.
 */
type LinkCandidate = {
  id: string;
  type: string;
  slug: string;
  oidcClientId: string | null;
  appRoute: { id: string } | null;
  ssoRoute: { id: string } | null;
};

export type SsoLinkProblem =
  | "sso_owner_mismatch"
  | "sso_type_mismatch"
  | "sso_owned_by_route"
  | "reserved_application"
  | "sso_already_linked"
  | "route_has_sso";

/** Why this app cannot be linked to this route; null when it can (or already is). */
export function ssoLinkProblem(
  config: Config,
  route: { id: string; ssoApplicationId: string | null },
  app: LinkCandidate,
): SsoLinkProblem | null {
  if (app.type !== "OIDC" && app.type !== "SAML") return "sso_type_mismatch";
  if (app.appRoute) return "sso_owned_by_route";
  // First-party clients (NAS, Keyway, deployment clients) are never merged away.
  if (isReservedApp(config, app)) return "reserved_application";
  if (app.ssoRoute && app.ssoRoute.id !== route.id) return "sso_already_linked";
  if (route.ssoApplicationId && route.ssoApplicationId !== app.id) return "route_has_sso";
  return null;
}

/** Whether the catalog may offer this app when attaching sign-in to a route. */
export function linkable(
  config: Config,
  app: Pick<LinkCandidate, "type" | "slug" | "oidcClientId"> & {
    appRoute: object | null;
    ssoRoute: object | null;
  },
): boolean {
  return (
    (app.type === "OIDC" || app.type === "SAML") &&
    !app.appRoute &&
    !app.ssoRoute &&
    !isReservedApp(config, app)
  );
}

const statusOf: Record<SsoLinkProblem, 400 | 409> = {
  sso_owner_mismatch: 409,
  sso_type_mismatch: 400,
  sso_owned_by_route: 409,
  reserved_application: 409,
  sso_already_linked: 409,
  route_has_sso: 409,
};

const idParam = z.object({ id: z.uuid() });

/** Link and unlink; both need the route's app and the sign-in app to be the caller's to manage. */
export function registerRouteSsoRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  async function manager(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!canUseLabServices(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  async function manageableRoute(
    tx: Prisma.TransactionClient,
    auth: Parameters<typeof manageableAppsWhere>[0],
    id: string,
  ) {
    const route = await tx.appRoute.findFirst({
      where: { id, application: manageableAppsWhere(auth) },
      include: { application: { include: { ownerRole: ownerRoleKey } } },
    });
    return route &&
      (route.zone !== "INFRA" || hasAdminRole(auth)) &&
      canManageApp(config, auth, route.application)
      ? route
      : null;
  }

  const audit = (
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    routeId: string,
    applicationId: string,
  ) =>
    tx.auditEvent.create({
      data: {
        actorId,
        action,
        targetType: "app_route",
        targetId: routeId,
        outcome: "success",
        detail: { applicationId },
      },
    });

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/sso",
      description:
        "Links an OIDC/SAML app to the route so both are one catalog entry. The app keeps its client and sign-in roles; it is no longer listed on its own.",
      request: { params: idParam, body: json(routeSsoLinkSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { auth } = result;
      const { id } = c.req.valid("param");
      const { applicationId } = c.req.valid("json");
      try {
        const outcome = await db.$transaction(async (tx) => {
          const initial = await manageableRoute(tx, auth, id);
          if (!initial) return "not_found" as const;
          await lockApplications(tx, [initial.applicationId, applicationId]);
          const route = await manageableRoute(tx, auth, id);
          // Someone else's app answers like a missing one.
          const candidate =
            route &&
            (await requireAppAccess(tx, config, auth, applicationId, {
              appRoute: { select: { id: true } },
              ssoRoute: { select: { id: true } },
            }));
          if (!route || !candidate) return "not_found" as const;
          const problem = ssoLinkProblem(config, route, candidate);
          if (problem) return problem;
          if (!sameOwner(route.application, candidate)) return "sso_owner_mismatch" as const;
          if (route.ssoApplicationId === candidate.id) return "ok" as const;
          await tx.appRoute.update({ where: { id }, data: { ssoApplicationId: candidate.id } });
          await audit(tx, auth.user.id, "app_route.sso.link", id, candidate.id);
          return "ok" as const;
        });
        if (outcome === "ok") return c.json({ ok: true as const }, 200);
        if (outcome === "not_found") return c.json({ error: "not_found" }, 404);
        return c.json({ error: outcome }, statusOf[outcome]);
      } catch (error) {
        // The same app linked to another route a moment ago.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "sso_already_linked" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/sso/unlink",
      description:
        "Separates the route and its sign-in app again; the app keeps its client and appears on its own.",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { auth } = result;
      const { id } = c.req.valid("param");
      const found = await db.$transaction(async (tx) => {
        const before = await manageableRoute(tx, auth, id);
        if (!before) return false;
        await lockAppOwnerPair(tx, before.applicationId);
        const route = await manageableRoute(tx, auth, id);
        if (!route) return false;
        if (!route.ssoApplicationId) return true;
        await tx.appRoute.update({ where: { id }, data: { ssoApplicationId: null } });
        await audit(tx, auth.user.id, "app_route.sso.unlink", id, route.ssoApplicationId);
        return true;
      });
      return found ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}

/**
 * Removes an app with what only it uses: protocol settings, pending SAML requests and its icon
 * (expired, so the icon cleanup deletes the stored object). Roles, links, preferences and
 * sign-in codes cascade. Its OIDC tokens stop working because the client no longer exists.
 */
export async function deleteApplicationRecord(
  tx: Prisma.TransactionClient,
  app: { id: string; slug: string; iconId: string | null },
): Promise<void> {
  await tx.applicationSso.deleteMany({ where: { applicationId: app.id } });
  await tx.samlRequest.deleteMany({ where: { spSlug: app.slug } });
  await tx.application.delete({ where: { id: app.id } });
  // Include private objects of all links removed by the cascade.
  await tx.applicationIconObject.updateMany({
    where: { applicationId: app.id, expiresAt: null },
    data: { expiresAt: new Date() },
  });
}
