import { Resolver } from "node:dns/promises";
import { createRoute, z } from "@hono/zod-openapi";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { RouteGuards } from "./route-guards.ts";
type Lookup = (host: string) => Promise<string[]>;
async function addresses(host: string) {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const read = async (promise: Promise<string[]>) =>
    promise.catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENODATA" || error.code === "ENOTFOUND") return [];
      throw error;
    });
  const [a, aaaa] = await Promise.all([
    read(resolver.resolve4(host)),
    read(resolver.resolve6(host)),
  ]);
  return [...a, ...aaaa];
}
export async function checkHost(host: string, expected: string, lookup: Lookup = addresses) {
  try {
    const found = [...new Set(await lookup(host))].sort();
    const ok = found.length === 1 && found[0] === expected;
    return {
      host,
      expected,
      ok,
      found,
      reason: ok ? null : found.length ? ("mismatch" as const) : ("missing" as const),
    };
  } catch {
    return { host, expected, ok: false, found: [], reason: "unreachable" as const };
  }
}
const input = z
  .strictObject({
    host: z.string().trim().toLowerCase().min(1).max(253),
    routeId: z.uuid().optional(),
  })
  .openapi("CustomHostCheckInput");
const output = z
  .object({
    host: z.string(),
    expected: z.ipv4(),
    found: z.array(z.string()),
    ok: z.boolean(),
    reason: z.enum(["missing", "mismatch", "unreachable"]).nullable(),
  })
  .openapi("CustomHostCheck");
export function registerHostCheck({ app, db, config }: RouteContext, admin: RouteGuards["admin"]) {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/custom-host-check",
      description:
        "Checks an operator-listed host against the WAN address using the deployment resolver. Does not write DNS or route state.",
      request: { body: json(input) },
      responses: {
        200: json(output),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { host, routeId } = c.req.valid("json");
      if (!config.APP_ROUTE_CUSTOM_HOSTS.includes(host))
        return c.json({ error: "custom_host_not_allowed" }, 400);
      if (!config.GATEWAY_WAN_ADDRESS) return c.json({ error: "custom_host_unavailable" }, 400);
      if (
        routeId &&
        !(await db.appRoute.findUnique({ where: { id: routeId }, select: { id: true } }))
      )
        return c.json({ error: "not_found" }, 404);
      if (
        await db.appRoute.findFirst({
          where: { customHost: host, ...(routeId ? { id: { not: routeId } } : {}) },
          select: { id: true },
        })
      )
        return c.json({ error: "hostname_exists" }, 409);
      return c.json(await checkHost(host, config.GATEWAY_WAN_ADDRESS), 200);
    },
  );
}
