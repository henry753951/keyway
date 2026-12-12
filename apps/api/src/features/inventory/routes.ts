import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  githubPeopleSchema,
  jobSchema,
  overviewSchema,
  providerSchema,
  snapshotSchema,
} from "./contracts.ts";
import { loadGithubPeople } from "./github-people.ts";
import { enqueueInventory } from "./jobs.ts";
import { inventoryConfigured, inventoryTarget } from "./providers.ts";

export function registerInventoryRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const authorized = async (c: Context) => {
    const auth = await authenticateRequest(c);
    return auth && hasAdminRole(auth) ? auth : null;
  };
  async function jobs() {
    return (
      await db.inventoryRun.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 })
    ).map((run) => ({
      id: run.id,
      provider: run.provider,
      target: run.target,
      status: run.status,
      updatedAt: run.updatedAt.toISOString(),
      summary: run.summary,
      errorCode: run.errorCode,
    }));
  }
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/sync-jobs",
      responses: { 200: json(z.array(jobSchema)), 403: json(errorSchema) },
    }),
    async (c) => {
      if (!(await authorized(c))) return c.json({ error: "forbidden" }, 403);
      return c.json(await jobs(), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/sync",
      responses: { 200: json(overviewSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      if (!(await authorized(c))) return c.json({ error: "forbidden" }, 403);
      const sources = await db.inventorySource.findMany();
      return c.json(
        {
          intervalMinutes: config.SYNC_INTERVAL_MINUTES,
          sources: (["github"] as const).map((provider) => {
            const target = inventoryTarget(config, provider);
            const source = sources.find(
              (item) => item.provider === provider && item.target === target,
            );
            return {
              provider,
              target,
              configured: inventoryConfigured(config, provider),
              mode: config.SYNC_GITHUB_MEMBERSHIP_ENABLED
                ? ("membership" as const)
                : ("inventory" as const),
              observedAt: source?.observedAt?.toISOString() ?? null,
              nextAttemptAt: source?.nextAttemptAt.toISOString() ?? null,
              snapshot: source?.snapshot ? snapshotSchema.parse(source.snapshot) : null,
            };
          }),
          jobs: await jobs(),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/sync/github/people",
      responses: { 200: json(githubPeopleSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      if (!(await authorized(c))) return c.json({ error: "forbidden" }, 403);
      return c.json(await loadGithubPeople(db, config), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/sync/{provider}/refresh",
      request: { params: z.object({ provider: providerSchema }) },
      responses: {
        202: json(z.object({ id: z.uuid() }).openapi("SyncStarted")),
        403: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (!auth) return c.json({ error: "forbidden" }, 403);
      const result = await enqueueInventory(
        db,
        config,
        c.req.valid("param").provider,
        auth.user.id,
      );
      if (result.status === "queued") return c.json({ id: result.id }, 202);
      if (result.status === "cooldown") return c.json({ error: "refresh_cooldown" }, 429);
      if (result.status === "provider_cooldown")
        return c.json({ error: "provider_rate_limited" }, 429);
      return c.json(
        {
          error:
            result.status === "account_mismatch"
              ? "inventory_account_mismatch"
              : "inventory_not_configured",
        },
        409,
      );
    },
  );
}
