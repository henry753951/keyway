import { createRoute } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { tabBarOf, tabBarSchema, tabBarUpdateSchema } from "./tabs.ts";

/** The signed-in person's phone tab bar; GET /api/v1/me carries it for the first paint. */
export function registerTabBarRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/tab-bar",
      request: { body: json(tabBarUpdateSchema) },
      responses: {
        200: json(tabBarSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      // 管理主控台's bar exists only for administrators; the server, not the dashboard, decides.
      if (input.context === "console" && !hasAdminRole(auth))
        return c.json({ error: "forbidden" }, 403);
      const user = await db.user.update({
        where: { id: auth.user.id },
        data:
          input.context === "console" ? { consoleTabs: input.tabs } : { workspaceTabs: input.tabs },
        select: { workspaceTabs: true, consoleTabs: true },
      });
      return c.json(tabBarOf(user), 200);
    },
  );
}
