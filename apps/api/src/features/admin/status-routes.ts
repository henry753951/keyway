import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";

const statusSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    services: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        status: z.enum(["operational", "unavailable", "disabled"]),
      }),
    ),
  })
  .openapi("ServiceStatus");

export function registerAdminStatusRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  async function authorized(c: Context) {
    const auth = await authenticateRequest(c);
    return auth && hasAdminRole(auth);
  }
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status",
      responses: {
        200: json(statusSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await authorized(c))) return c.json({ error: "forbidden" }, 403);
      const services: z.infer<typeof statusSchema>["services"] = [];
      const check = async (
        key: string,
        label: string,
        enabled: boolean,
        operation: () => Promise<unknown>,
      ) => {
        let status: "operational" | "unavailable" | "disabled" = "disabled";
        if (enabled)
          try {
            await operation();
            status = "operational";
          } catch {
            status = "unavailable";
          }
        services.push({ key, label, status });
      };
      await check("database", "PostgreSQL", true, () => db.$queryRaw`SELECT 1`);
      const client =
        config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
          ? new S3Client({
              region: config.S3_REGION,
              ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
              forcePathStyle: config.S3_FORCE_PATH_STYLE,
              maxAttempts: 1,
              credentials: {
                accessKeyId: config.S3_ACCESS_KEY_ID,
                secretAccessKey: config.S3_SECRET_ACCESS_KEY,
              },
            })
          : null;
      for (const [key, label, bucket] of [["icons", "應用圖示", config.S3_BUCKET]])
        await check(key!, label!, Boolean(client && bucket), async () =>
          client!.send(new HeadBucketCommand({ Bucket: bucket! }), {
            abortSignal: AbortSignal.timeout(3000),
          }),
        );
      return c.json({ checkedAt: new Date().toISOString(), services }, 200);
    },
  );
}
