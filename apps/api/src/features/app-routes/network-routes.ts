import { createRoute, z } from "@hono/zod-openapi";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { compileInTx, ConfigInvalidError } from "./config-compiler.ts";
import { networkInputSchema, upstreamNetworkSchema } from "./contracts.ts";
import {
  cidrContains as cidrHas,
  networkProblem,
  parseCidrList,
  parseCidr,
  type Cidr,
} from "./gateway-config.ts";
import type { RouteGuards } from "./route-guards.ts";
import { routeHost, type RouteSuffixes } from "./suffixes.ts";

const idParam = z.object({ id: z.uuid() });

/** Approved upstream networks: adding one, and what removing one changes. Admins only. */
export function registerNetworkRoutes(
  { app, db, config }: RouteContext,
  { admin, suffixes }: Pick<RouteGuards, "admin"> & { suffixes: RouteSuffixes | null },
): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/networks",
      request: { body: json(networkInputSchema) },
      responses: {
        200: json(upstreamNetworkSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        422: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const network = parseCidr(input.cidr);
      if (!network) return c.json({ error: "invalid_cidr" }, 400);
      if (networkProblem(network, parseCidrList(config.GATEWAY_BLOCKED_CIDRS)))
        return c.json({ error: "network_blocked" }, 400);
      try {
        const created = await db.$transaction(async (tx) => {
          const row = await tx.upstreamNetwork.create({
            data: { cidr: network.text, label: input.label },
          });
          await tx.auditEvent.create({
            data: {
              actorId: result.auth.user.id,
              action: "app_route.network.add",
              targetType: "upstream_network",
              targetId: row.id,
              outcome: "success",
              detail: { cidr: network.text },
            },
          });
          await compileInTx(tx, config, { actorId: result.auth.user.id, touched: [] });
          return row;
        });
        return c.json({ id: created.id, cidr: created.cidr, label: created.label, routes: 0 }, 200);
      } catch (error) {
        if (error instanceof ConfigInvalidError)
          return c.json({ error: "gateway_config_invalid" }, 422);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "network_exists" }, 409);
        throw error;
      }
    },
  );

  /**
   * What removing a network changes. Routes whose address no other approved network covers are
   * kept but no longer served (their sync status says 目的地不在核准網段) until a network covers
   * them again or their address changes.
   */
  async function networkImpact(tx: Prisma.TransactionClient | typeof db, removed: { id: string }) {
    const [networks, routes] = await Promise.all([
      tx.upstreamNetwork.findMany({ select: { id: true, cidr: true } }),
      tx.appRoute.findMany({
        orderBy: { hostnameLabel: "asc" },
        select: {
          id: true,
          hostnameLabel: true,
          zone: true,
          namespace: true,
          customHost: true,
          ingress: true,
          upstreamHost: true,
        },
      }),
    ]);
    const network = networks.find((item) => item.id === removed.id);
    const parsed = network ? parseCidr(network.cidr) : null;
    if (!parsed || config.GATEWAY_ALLOW_ANY_UPSTREAM) return { unserved: [] };
    const rest = networks
      .filter((item) => item.id !== removed.id)
      .map((item) => parseCidr(item.cidr))
      .filter((item): item is Cidr => item !== null);
    const loses = (host: string) =>
      cidrHas(parsed, host) && !rest.some((item) => cidrHas(item, host));
    const view = (route: (typeof routes)[number]) => ({
      id: route.id,
      hostname: suffixes ? routeHost(suffixes, route) : route.hostnameLabel,
    });
    return {
      unserved: routes.filter((route) => loses(route.upstreamHost)).map(view),
    };
  }

  const affectedRouteSchema = z.object({ id: z.uuid(), hostname: z.string() });
  const networkDeletionSchema = z
    .object({
      network: upstreamNetworkSchema,
      /** Routes kept but no longer served: no other approved network covers their address. */
      unserved: z.array(affectedRouteSchema),
    })
    .openapi("UpstreamNetworkDeletion");

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/networks/{id}/deletion",
      description: "What removing this approved network changes. Nothing changes.",
      request: { params: idParam },
      responses: {
        200: json(networkDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const network = await db.upstreamNetwork.findUnique({
        where: { id: c.req.valid("param").id },
      });
      if (!network) return c.json({ error: "not_found" }, 404);
      const impact = await networkImpact(db, network);
      return c.json(
        {
          network: {
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            routes: impact.unserved.length,
          },
          ...impact,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/networks/{id}/delete",
      description:
        "Removes an approved network, never refused while routes use it: routes no other network covers stay saved but are left out of the gateway configuration (sync status network_not_approved), as GET …/deletion lists.",
      request: { params: idParam },
      responses: {
        200: json(
          z
            .object({ ok: z.literal(true), unserved: z.array(affectedRouteSchema) })
            .openapi("UpstreamNetworkRemoved"),
        ),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        422: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const outcome = await db
        .$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('gateway_config'))::text`;
            const network = await tx.upstreamNetwork.findUnique({ where: { id } });
            if (!network) return null;
            const { unserved } = await networkImpact(tx, network);
            await tx.upstreamNetwork.delete({ where: { id } });
            await tx.auditEvent.create({
              data: {
                actorId: result.auth.user.id,
                action: "app_route.network.remove",
                targetType: "upstream_network",
                targetId: id,
                outcome: "success",
                detail: { cidr: network.cidr, unserved: unserved.map((route) => route.id) },
              },
            });
            // Untouched routes that no longer pass are left out, not refused (settle()).
            await compileInTx(tx, config, { actorId: result.auth.user.id, touched: [] });
            return { unserved };
          },
          { timeout: 15_000 },
        )
        .catch((error: unknown) => {
          if (error instanceof ConfigInvalidError) return "config_invalid" as const;
          throw error;
        });
      if (outcome === "config_invalid") return c.json({ error: "gateway_config_invalid" }, 422);
      if (!outcome) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const, unserved: outcome.unserved }, 200);
    },
  );
}
