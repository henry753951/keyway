import { overLimit } from "../../lib/rate-limit.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import {
  isRecentlyVerified,
  json,
  type Authenticated,
  type RouteContext,
} from "../../http/context.ts";
import {
  accessTokenSchema,
  createdTokenSchema,
  createToken,
  revokeToken,
  revokePreviousAccessToken,
  rotateToken,
  rotateTokenSchema,
  TOKEN_SCOPES,
  tokenInclude,
  tokenProblem,
  tokenView,
} from "../access-tokens/tokens.ts";
import type { RouteRecord } from "./store.ts";
import { routeSuffixes } from "./suffixes.ts";

const idParam = z.object({ id: z.uuid() });
const tokenParam = z.object({ id: z.uuid(), tokenId: z.uuid() });

export const routeServiceTokenInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** GATEWAY: calls the app through the gateway; DIRECTORY: reads who may use the app. */
    scopes: z.array(z.enum(TOKEN_SCOPES)).min(1).max(2),
    rateLimit: z.number().int().min(1).max(100_000).nullable().default(null),
    directoryRateLimit: z.number().int().min(60).max(6000).nullable().default(null),
    expiresAt: z.iso.datetime().nullable().default(null),
  })
  .strict()
  .openapi("NewRouteServiceToken");

const listSchema = z.object({ items: z.array(accessTokenSchema) }).openapi("RouteServiceTokens");

/**
 * 服務權杖 of one route: tokens bound to this route alone, which its owner (or an admin) creates,
 * rotates and revokes. Every change is audited; secrets are shown once.
 */
export function registerServiceTokenRoutes(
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
  },
): void {
  const suffixes = routeSuffixes(config);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
  };
  /** Service tokens bound to exactly this route. */
  const ownTokens = (routeId: string): Prisma.AccessTokenWhereInput => ({
    kind: "SERVICE",
    routes: { some: { routeId }, every: { routeId } },
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/{id}/service-tokens",
      request: { params: idParam },
      responses: { 200: json(listSchema), ...errors },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      const items = await db.accessToken.findMany({
        where: ownTokens(id),
        orderBy: { createdAt: "desc" },
        include: tokenInclude,
        take: 100,
      });
      return c.json({ items: items.map((item) => tokenView(item, suffixes)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/service-tokens",
      description: "Creates a service token for this route; the secret is shown once.",
      request: { params: idParam, body: json(routeServiceTokenInputSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      const input = c.req.valid("json");
      const request = { ...input, routeIds: [id], kind: "SERVICE" as const };
      const problem = tokenProblem(request);
      if (problem) return c.json({ error: problem }, 400);
      return c.json(
        await createToken(db, result.auth.user.id, request, suffixes, { route: id }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/rotate",
      request: { params: tokenParam, body: json(rotateTokenSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id, tokenId } = c.req.valid("param");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const rotated = await rotateToken(
        db,
        result.auth.user.id,
        { id: tokenId, ...ownTokens(id) },
        c.req.valid("json").overlapHours,
        suffixes,
      );
      return rotated ? c.json(rotated, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke-previous",
      request: { params: tokenParam },
      responses: { 200: json(okSchema), 409: json(errorSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id, tokenId } = c.req.valid("param");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const outcome = await revokePreviousAccessToken(db, result.auth.user.id, {
        id: tokenId,
        ...ownTokens(id),
      });
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "no_previous") return c.json({ error: outcome }, 409);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke",
      request: { params: tokenParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id, tokenId } = c.req.valid("param");
      if (!(await helpers.manageableRoute(db, result.auth, id)))
        return c.json({ error: "not_found" }, 404);
      return (await revokeToken(db, result.auth.user.id, { id: tokenId, ...ownTokens(id) }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
