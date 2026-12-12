import { createRoute, z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { manageableAppsWhere } from "../admin/app-access.ts";
import {
  appRouteChangedSchema,
  configInvalidSchema,
  gatewaySyncSchema,
  revertRouteSchema,
  routeConflictSchema,
  routeHistorySchema,
} from "./contracts.ts";
import { answerChange } from "./change-response.ts";
import type { Actor, RouteChanges } from "./route-changes.ts";
import { parseSnapshot } from "./route-snapshot.ts";
import type { RouteRecord } from "./store.ts";
import { routeSuffixes } from "./suffixes.ts";
import { waitForSync } from "./sync.ts";

const idParam = z.object({ id: z.uuid() });
const HISTORY_PAGE = 20;

/** 變更紀錄, 復原 and the sync status the dashboard waits on after a save. */
export function registerRevisionRoutes(
  { app, db, config }: RouteContext,
  helpers: {
    manager: (
      c: Context,
    ) => Promise<
      | { readonly auth: Authenticated }
      | { readonly response: Response & TypedResponse<{ error: string }, 401 | 403, "json"> }
    >;
    manageableRoute: (
      tx: Prisma.TransactionClient | typeof db,
      auth: Authenticated,
      id: string,
    ) => Promise<RouteRecord | null>;
    changes: RouteChanges;
    actorOf: (auth: Authenticated) => Actor;
  },
): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/{id}/history",
      description: `The route's revisions, newest first, ${HISTORY_PAGE} at a time (up to 50 are kept, for 180 days).`,
      request: {
        params: idParam,
        query: z.object({
          cursor: z
            .string()
            .regex(/^\d{1,9}$/)
            .optional()
            .openapi({
              description: "`nextCursor` of the previous page: revisions older than this one.",
            }),
        }),
      },
      responses: {
        200: json(routeHistorySchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { cursor } = c.req.valid("query");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      const rows = await db.appRouteRevision.findMany({
        where: { routeId: id, ...(cursor ? { revision: { lt: Number(cursor) } } : {}) },
        orderBy: { revision: "desc" },
        take: HISTORY_PAGE + 1,
      });
      const page = rows.slice(0, HISTORY_PAGE);
      const actorIds = [...new Set(page.flatMap((row) => (row.actorId ? [row.actorId] : [])))];
      const users = actorIds.length
        ? await db.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, displayName: true },
          })
        : [];
      const names = new Map(users.map((user) => [user.id, user.displayName]));
      return c.json(
        {
          revisions: page.map((row) => ({
            revision: row.revision,
            changed: row.changed,
            source: row.source,
            actor:
              row.actorId && names.has(row.actorId)
                ? { id: row.actorId, name: names.get(row.actorId)! }
                : null,
            createdAt: row.createdAt.toISOString(),
            snapshot: parseSnapshot(row.data),
          })),
          nextCursor: rows.length > HISTORY_PAGE ? page.at(-1)!.revision : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/revert",
      description:
        "復原 and 還原成這個版本: puts the fields changed after `toRevision` back as they were then, as a new revision that takes effect at once. Validated again like any change (networks and blocks may have changed since). 409 when the route is no longer at `expectedRevision`.",
      request: { params: idParam, body: json(revertRouteSchema) },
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
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { toRevision, expectedRevision } = c.req.valid("json");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      return answerChange(
        c,
        await helpers.changes.revert(
          helpers.actorOf(result.auth),
          id,
          toRevision,
          expectedRevision,
        ),
        routeSuffixes(config),
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/sync",
      description:
        "Where the gateways stand: the newest configuration version and access generation, and what each agent acked. With `since` (a previous `cursor`) it waits up to 20 s for a change and answers 204 when there was none.",
      request: {
        query: z.object({
          since: z.string().max(64).optional(),
        }),
      },
      responses: {
        200: json(gatewaySyncSchema),
        204: { description: "Nothing changed while waiting" },
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      c.header("Cache-Control", "no-store");
      const routes = await db.appRoute.findMany({
        where: { application: manageableAppsWhere(result.auth) },
        select: { id: true },
      });
      const since = c.req.valid("query").since ?? null;
      const sync = await waitForSync(
        db,
        routes.map((route) => route.id),
        since,
        c.req.raw.signal,
      );
      return sync ? c.json(sync, 200) : c.body(null, 204);
    },
  );
}
