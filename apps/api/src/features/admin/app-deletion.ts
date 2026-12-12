import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { commitRemoval } from "../app-routes/route-changes.ts";
import { latestPublished } from "../app-routes/store.ts";
import { deleteApplicationRecord } from "../app-routes/sso-link.ts";
import { routeHost, routeSuffixes, type RouteAddress } from "../app-routes/suffixes.ts";
import { deploymentClient } from "../application-sso/settings.ts";
import type { Config } from "../../lib/config.ts";
import { canUseLabServices, requireAppAccess, lockAppOwnerPair } from "./app-access.ts";

const idParam = z.object({ id: z.uuid() });

export const appDeletionSchema = z
  .object({
    app: z.object({
      id: z.uuid(),
      slug: z.string(),
      name: z.string(),
      type: z.enum(["BOOKMARK", "OIDC", "SAML", "FORWARD_AUTH"]),
    }),
    /** The app route that owns this entry; it is deleted too and removed from the gateway. */
    route: z
      .object({
        id: z.uuid(),
        hostname: z.string(),
        /** The gateway serves it now; deleting removes it there at once. */
        served: z.boolean(),
      })
      .nullable(),
    /** The route's linked sign-in app: it stays, as its own entry. */
    linkedSignIn: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).nullable(),
    /** A route that signs people in with this app: the route stays, unlinked. */
    signInFor: z.object({ id: z.uuid(), hostname: z.string() }).nullable(),
    /** OIDC/SAML settings and credentials that are deleted; signing in through it stops. */
    sso: z.object({ protocol: z.enum(["OIDC", "SAML"]) }).nullable(),
    /** Extra addresses, role grants, directory roles and personal preferences that go with it. */
    links: z.number().int(),
    accessRoles: z.number().int(),
    directoryRoles: z.number().int(),
    preferences: z.number().int(),
    icon: z.boolean(),
    /**
     * Extra consequences of deleting a first-party app (NAS, Keyway's own clients,
     * deployment-configured ones). When present, confirm with an extra step (type the slug).
     */
    warnings: z.array(z.string()),
  })
  .openapi("AppDeletion");

/** What else breaks when a first-party app goes; empty for ordinary apps. */
export function deletionWarnings(
  config: Config,
  app: { slug: string; oidcClientId: string | null },
): string[] {
  const warnings: string[] = [];
  const configured = deploymentClient(config, app.oidcClientId)
    ? `OIDC_CLIENTS_JSON 的 ${app.oidcClientId}`
    : null;
  if (configured)
    warnings.push(
      `此應用由部署設定建立，重新部署後會再出現；要永久移除，請一併從部署設定刪除 ${configured}。`,
    );
  if (app.slug === "nas")
    warnings.push(
      "NAS 將無法再用 Keyway 登入。可在「NAS 帳號」重新建立 NAS 登入，但要把新的 Client secret 填回 DSM；NAS 帳號與同步不受影響。",
    );
  if (app.slug === "keyway")
    warnings.push("這是 Keyway 自己的入口項目；刪除後應用目錄不再顯示 Keyway。");
  return warnings;
}

export const appDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** Gateway configuration that removed the app's route; null without a served route. */
    gatewayVersion: z.number().int().nullable(),
    /** The configuration without the route could not be compiled yet; retried within 30 s. */
    removalPending: z.boolean(),
  })
  .openapi("AppDeleted");

const include = {
  appRoute: true,
  ssoRoute: true,
  sso: { select: { applicationId: true } },
  _count: { select: { links: true, roles: true, directoryRoles: true, preferences: true } },
} as const;

/**
 * Deleting an app from 應用目錄: first the impact, then the deletion.
 * A route-backed app takes its route with it, and the gateway stops serving it at once.
 * Deletion is never refused: first-party apps (NAS, Keyway, deployment-configured clients) list
 * extra warnings, and clients confirm them with an extra step.
 */
export function registerAppDeletionRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  const suffixes = routeSuffixes(config);
  const servedNow = async (routeId: string) =>
    Boolean((await latestPublished(db))?.config.routes.some((route) => route.id === routeId));

  async function load(c: Parameters<typeof authenticateRequest>[0], id: string) {
    const auth = await authenticateRequest(c);
    if (!auth) return { error: "unauthorized", status: 401 } as const;
    if (!canUseLabServices(auth)) return { error: "forbidden", status: 403 } as const;
    const record = await requireAppAccess(db, config, auth, id, include);
    if (!record) return { error: "not_found", status: 404 } as const;
    return { auth, record } as const;
  }

  const hostOf = (route: RouteAddress) =>
    suffixes ? routeHost(suffixes, route) : route.hostnameLabel;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps/{id}/deletion",
      description: "What deleting this app removes and what stays. Nothing changes.",
      request: { params: idParam },
      responses: {
        200: json(appDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const loaded = await load(c, c.req.valid("param").id);
      if ("error" in loaded) return c.json({ error: loaded.error }, loaded.status);
      const { record } = loaded;
      const route = record.appRoute;
      const linked = route?.ssoApplicationId
        ? await db.application.findUnique({
            where: { id: route.ssoApplicationId },
            select: { id: true, slug: true, name: true },
          })
        : null;
      return c.json(
        {
          app: { id: record.id, slug: record.slug, name: record.name, type: record.type },
          route: route
            ? { id: route.id, hostname: hostOf(route), served: await servedNow(route.id) }
            : null,
          linkedSignIn: linked,
          signInFor: record.ssoRoute
            ? { id: record.ssoRoute.id, hostname: hostOf(record.ssoRoute) }
            : null,
          sso:
            record.sso && (record.type === "OIDC" || record.type === "SAML")
              ? { protocol: record.type }
              : null,
          links: record._count.links,
          accessRoles: record._count.roles,
          directoryRoles: record._count.directoryRoles,
          preferences: record._count.preferences,
          icon: record.iconId !== null,
          warnings: deletionWarnings(config, record),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/delete",
      description:
        "Deletes the app with everything GET …/deletion lists. A route-backed app's route is deleted too, which takes effect at once like every route change.",
      request: { params: idParam },
      responses: {
        200: json(appDeletedSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const loaded = await load(c, c.req.valid("param").id);
      if ("error" in loaded) return c.json({ error: loaded.error }, loaded.status);
      const { auth, record } = loaded;
      const removal = await commitRemoval(db, config, auth.user.id, async (tx) => {
        await lockAppOwnerPair(tx, record.id);
        const current = await requireAppAccess(tx, config, auth, record.id, { appRoute: true });
        if (!current) return undefined;
        const route = current.appRoute;
        if (route) {
          await tx.appRoute.delete({ where: { id: route.id } });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "app_route.delete",
              targetType: "app_route",
              targetId: route.id,
              outcome: "success",
              detail: {
                hostname: route.hostnameLabel,
                ownerId: current.ownerId,
                ownerRoleId: current.ownerRoleId,
                withApplication: current.id,
              },
            },
          });
        }
        // A route signing in with this app keeps working without it (the link is set null).
        await deleteApplicationRecord(tx, current);
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.delete",
            targetType: "application",
            targetId: current.id,
            outcome: "success",
            detail: {
              slug: current.slug,
              name: current.name,
              ...(route ? { routeId: route.id } : {}),
            },
          },
        });
        return route?.id ?? null;
      });
      if (removal.result === undefined) return c.json({ error: "not_found" }, 404);
      return c.json(
        {
          ok: true as const,
          gatewayVersion: removal.result ? removal.configVersion : null,
          removalPending: removal.result ? removal.removalPending : false,
        },
        200,
      );
    },
  );
}
