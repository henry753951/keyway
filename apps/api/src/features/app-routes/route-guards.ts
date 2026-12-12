import { createHash, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { canManageApp, canUseLabServices, manageableAppsWhere } from "../admin/app-access.ts";
import type { Actor } from "./route-changes.ts";
import { routeInclude } from "./store.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Who may call the app-route endpoints: admins, app managers, and the gateway agents. */
export function routeGuards({ db, config, authenticateRequest }: RouteContext) {
  async function admin(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  /** Members and admins; each route handler still checks the app's owner. */
  async function manager(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!canUseLabServices(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  /** The route when this person may manage its app; null answers 404. */
  async function manageableRoute(
    tx: Prisma.TransactionClient | typeof db,
    auth: Parameters<typeof manageableAppsWhere>[0],
    id: string,
  ) {
    const route = await tx.appRoute.findFirst({
      where: { id, application: manageableAppsWhere(auth) },
      include: routeInclude,
    });
    return route &&
      (route.zone !== "INFRA" || hasAdminRole(auth)) &&
      canManageApp(config, auth, route.application)
      ? route
      : null;
  }

  /** Who saved a change: a script (API token) or the web; administrators may set a custom host. */
  const actorOf = (auth: Authenticated): Actor => ({
    auth: { user: { id: auth.user.id }, roles: auth.roles },
    id: auth.user.id,
    source: auth.via === "api_token" ? "API" : "WEB",
    admin: hasAdminRole(auth),
    guestWrite: auth.via !== "api_token" || auth.apiToken?.scopes.includes("guests:write") === true,
  });

  /** Gateway agents: bearer token, no cookies, so no browser can call these. */
  function agentAllowed(c: Context): boolean {
    const token = config.GATEWAY_AGENT_TOKEN;
    const header = c.req.header("authorization") ?? "";
    if (!token || !header.startsWith("Bearer ")) return false;
    return timingSafeEqual(digest(header.slice(7)), digest(token));
  }

  return { admin, manager, manageableRoute, actorOf, agentAllowed };
}

export type RouteGuards = ReturnType<typeof routeGuards>;
