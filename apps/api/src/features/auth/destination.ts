import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { safeReturnTo } from "../../../../../packages/return-to.ts";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { clientInfo } from "../../lib/device.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import { oidcAdapter } from "../../idp/oidc-adapter.ts";
import { createIconStorage, type IconStorage } from "../application-icons/storage.ts";
import { routeReturnTarget } from "../gateway/gateway.ts";

/** The app a sign-in continues to: its shown name and, when it has one, its icon object. */
export type Destination = { applicationId: string; name: string; iconId: string | null };

type Shown = { id: string; name: string; enabled: boolean; iconId: string | null };
const shown = { id: true, name: true, enabled: true, iconId: true } as const;

/**
 * An OIDC/SAML app that is the sign-in client of an app route is listed as that route's entry
 * (one item in the directory), so it is named the same way here.
 */
function entry(
  app: Shown & { ssoRoute: { enabled: boolean; application: Shown } | null },
): Destination | null {
  // A disabled client cannot sign anyone in, whatever lists it.
  if (!app.enabled) return null;
  const route = app.ssoRoute;
  const listed = route?.enabled && route.application.enabled ? route.application : app;
  return { applicationId: listed.id, name: listed.name, iconId: listed.iconId };
}

const withRoute = {
  ...shown,
  type: true,
  ssoRoute: { select: { enabled: true, application: { select: shown } } },
} as const;

/**
 * Which registered, enabled app a validated continuation URL leads to; null for anything
 * else. The URL passes the same rules as the dashboard's before anything is looked up, and
 * nothing about the target (its host, client id or route) is ever returned.
 */
export async function resolveDestination(
  db: Db,
  config: Config,
  raw: string,
): Promise<Destination | null> {
  const samlIssuer = config.SAML_ISSUER ?? config.OIDC_ISSUER;
  const href = safeReturnTo(
    raw,
    config.OIDC_ISSUER ? new URL(config.OIDC_ISSUER).origin : "",
    samlIssuer ? new URL(samlIssuer).origin : "",
    config.PUBLIC_ORIGIN,
  );
  if (!href) return null;
  const target = new URL(href);
  const portal = target.origin === new URL(config.PUBLIC_ORIGIN).origin;

  if (portal && target.pathname === "/api/v1/gateway/authorize") {
    const route = await db.appRoute.findUnique({
      where: { id: target.searchParams.get("route") ?? "" },
      select: {
        enabled: true,
        hostnameLabel: true,
        zone: true,
        namespace: true,
        customHost: true,
        ingress: true,
        application: { select: shown },
      },
    });
    if (!route?.enabled || !route.application.enabled) return null;
    // The same check the gateway makes: the page to return to is on this route's host.
    if (!routeReturnTarget(config, route, target.searchParams.get("returnTo") ?? "")) return null;
    const app = route.application;
    return { applicationId: app.id, name: app.name, iconId: app.iconId };
  }

  const interaction = /^\/interaction\/([A-Za-z0-9_-]+)$/.exec(target.pathname)?.[1];
  if (interaction && config.OIDC_ISSUER && target.origin === new URL(config.OIDC_ISSUER).origin) {
    if (!config.OIDC_STORAGE_KEY) return null;
    // The provider's own pending interaction (sealed in the OIDC store); expired, consumed or
    // unknown ones simply are not found. With `config`, a disabled client is not found either.
    const details = await oidcAdapter(
      db,
      Buffer.from(config.OIDC_STORAGE_KEY, "base64"),
      config,
    )("Interaction").find(interaction);
    const params: unknown = details?.params;
    const clientId =
      typeof params === "object" && params !== null && "client_id" in params
        ? params.client_id
        : null;
    if (typeof clientId !== "string") return null;
    const app = await db.application.findUnique({
      where: { oidcClientId: clientId },
      select: withRoute,
    });
    return app?.type === "OIDC" ? entry(app) : null;
  }

  const slug = /^\/sso\/([a-z][a-z0-9-]{2,63})$/.exec(target.pathname)?.[1];
  if (slug && samlIssuer && target.origin === new URL(samlIssuer).origin) {
    const app = await db.application.findUnique({
      where: { slug },
      select: { ...withRoute, sso: { select: { revokedAt: true } } },
    });
    return app?.type === "SAML" && !app.sso?.revokedAt ? entry(app) : null;
  }
  return null;
}

// Long enough for a signed SAML redirect, which the continuation rules allow up to 20 000.
const returnToQuery = z.object({ returnTo: z.string().min(1).max(24_000) });
const destinationSchema = z
  .object({ name: z.string().nullable(), icon: z.boolean() })
  .openapi("SignInDestination");

/**
 * Names the app a sign-in continues to, before anyone has signed in. Only the name and
 * whether an icon exists are returned, and only for registered, enabled apps.
 */
export function registerDestinationRoutes(
  { app, db, config }: RouteContext,
  storage: IconStorage | null = createIconStorage(config),
): void {
  // Per visitor address; the name and icon reads of one page view share it.
  const perSource = LIMITS.destination;
  const limited = (c: Context) =>
    overLimit(
      db,
      perSource,
      sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress),
    );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/destination",
      request: { query: returnToQuery },
      responses: { 200: json(destinationSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      if (await limited(c)) return c.json({ error: "rate_limited" }, 429);
      const found = await resolveDestination(db, config, c.req.valid("query").returnTo);
      return c.json({ name: found?.name ?? null, icon: Boolean(found?.iconId && storage) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/destination/icon",
      request: { query: returnToQuery },
      responses: {
        200: {
          description: "The destination app's processed icon",
          content: { "image/webp": { schema: z.string().openapi({ format: "binary" }) } },
        },
        404: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      if (await limited(c)) return c.json({ error: "rate_limited" }, 429);
      const found = await resolveDestination(db, config, c.req.valid("query").returnTo);
      if (!found?.iconId) return c.json({ error: "not_found" }, 404);
      if (!storage) return c.json({ error: "icon_storage_unavailable" }, 503);
      try {
        const bytes = await storage.read({ id: found.iconId, applicationId: found.applicationId });
        if (!bytes) return c.json({ error: "not_found" }, 404);
        return new Response(new Uint8Array(bytes), {
          headers: {
            "Content-Type": "image/webp",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline; filename=icon.webp",
          },
        });
      } catch {
        return c.json({ error: "icon_storage_unavailable" }, 503);
      }
    },
  );
}
