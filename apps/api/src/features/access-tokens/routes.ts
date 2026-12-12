import { overLimit } from "../../lib/rate-limit.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { routeHost, routeSuffixes, type RouteAddress } from "../app-routes/suffixes.ts";
import { memberAdmitted, memberRule } from "../app-routes/member-access.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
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
  tokenRouteSchema,
  tokenView,
  type TokenRecord,
} from "./tokens.ts";

const tokenListSchema = z
  .object({
    /** Routes a new token here may use: they accept tokens and the person may open them. */
    routes: z.array(tokenRouteSchema),
    items: z.array(accessTokenSchema),
  })
  .openapi("AccessTokenList");
const newTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    routeIds: z.array(z.uuid()).min(1).max(50),
    /** Null never expires. */
    expiresAt: z.iso.datetime().nullable(),
  })
  .strict()
  .openapi("NewAccessToken");
export const newServiceTokenSchema = newTokenSchema
  .extend({
    rateLimit: z.number().int().min(1).max(100_000).nullable(),
    /** Default GATEWAY. DIRECTORY needs exactly one route. */
    scopes: z.array(z.enum(TOKEN_SCOPES)).min(1).max(2).optional(),
    directoryRateLimit: z.number().int().min(60).max(6000).nullable().optional(),
  })
  .strict()
  .openapi("NewServiceToken");
const tokenLimitSchema = z
  .object({ rateLimit: z.number().int().min(1).max(100_000).nullable() })
  .strict()
  .openapi("AccessTokenLimit");
const idParam = z.object({ id: z.uuid() });

/**
 * Access tokens for tools calling routed apps without single sign-on. Members create personal
 * tokens for routes they may open; admins also create service tokens and set rate limits.
 * The gateway checks tokens from memory; nothing here is on the request path.
 */
export function registerAccessTokenRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const suffixes = routeSuffixes(config);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
  };
  const hostname = (route: RouteAddress) =>
    suffixes ? routeHost(suffixes, route) : route.hostnameLabel;
  const view = (record: TokenRecord) => tokenView(record, suffixes);

  /** Routes that accept tokens on some path and, for a person, that they may open. */
  async function tokenRoutes(roles: string[] | null) {
    const routes = await db.appRoute.findMany({
      where: { rules: { some: { mode: { in: ["SSO_OR_TOKEN", "TOKEN"] } } } },
      orderBy: { hostnameLabel: "asc" },
      include: { application: { include: { roles: { include: { role: true } } } } },
    });
    return routes
      .filter(
        (route) =>
          roles === null ||
          memberAdmitted(
            memberRule(
              route,
              route.application.roles.map((rule) => rule.role.key),
            ),
            { active: true, roles },
          ),
      )
      .map((route) => ({
        id: route.id,
        name: route.application.name,
        hostname: hostname(route),
      }));
  }

  async function signedIn(c: Context, admin: boolean) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (admin && !hasAdminRole(auth))
      return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  async function create(
    actorId: string,
    input: z.infer<typeof newTokenSchema> & {
      scopes?: ("GATEWAY" | "DIRECTORY")[] | undefined;
      directoryRateLimit?: number | null | undefined;
    },
    allowed: { id: string }[],
    kind: "PERSONAL" | "SERVICE",
    rateLimit: number | null,
  ) {
    const ids = [...new Set(input.routeIds)];
    if (!ids.every((id) => allowed.some((route) => route.id === id))) return null;
    const request = { ...input, kind, rateLimit };
    if (tokenProblem(request)) return null;
    return createToken(db, actorId, request, suffixes);
  }

  const revoke = (actorId: string, where: Parameters<typeof revokeToken>[2]) =>
    revokeToken(db, actorId, where);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/access-tokens",
      responses: { 200: json(tokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const [routes, items] = await Promise.all([
        tokenRoutes(result.auth.roles),
        db.accessToken.findMany({
          where: { ownerId: result.auth.user.id, kind: "PERSONAL" },
          orderBy: { createdAt: "desc" },
          include: tokenInclude,
          take: 200,
        }),
      ]);
      return c.json({ routes, items: items.map(view) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens",
      request: { body: json(newTokenSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const created = await create(
        result.auth.user.id,
        c.req.valid("json"),
        await tokenRoutes(result.auth.roles),
        "PERSONAL",
        null,
      );
      return created ? c.json(created, 200) : c.json({ error: "invalid_token_request" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens/{id}/revoke-previous",
      request: { params: idParam },
      responses: { 200: json(okSchema), 409: json(errorSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const outcome = await revokePreviousAccessToken(db, result.auth.user.id, {
        id,
        ownerId: result.auth.user.id,
        kind: "PERSONAL",
      });
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "no_previous") return c.json({ error: outcome }, 409);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revoke(result.auth.user.id, { id, ownerId: result.auth.user.id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/access-tokens",
      responses: { 200: json(tokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const [routes, items] = await Promise.all([
        tokenRoutes(null),
        db.accessToken.findMany({
          orderBy: { createdAt: "desc" },
          include: tokenInclude,
          take: 500,
        }),
      ]);
      return c.json({ routes, items: items.map(view) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens",
      request: { body: json(newServiceTokenSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const { rateLimit, ...input } = c.req.valid("json");
      // A directory token reads one app's people: any route may have one, token rules or not.
      const allowed = input.scopes?.includes("DIRECTORY")
        ? await db.appRoute.findMany({ select: { id: true } })
        : await tokenRoutes(null);
      const created = await create(result.auth.user.id, input, allowed, "SERVICE", rateLimit);
      return created ? c.json(created, 200) : c.json({ error: "invalid_token_request" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/access-tokens/{id}",
      request: { params: idParam, body: json(tokenLimitSchema) },
      responses: { 200: json(accessTokenSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { rateLimit } = c.req.valid("json");
      const updated = await db.$transaction(async (tx) => {
        const changed = await tx.accessToken.updateMany({
          where: { id, revokedAt: null },
          data: { rateLimit },
        });
        if (changed.count !== 1) return null;
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "access_token.limit",
            targetType: "access_token",
            targetId: id,
            outcome: "success",
            detail: { rateLimit: rateLimit ?? "none" },
          },
        });
        return tx.accessToken.findUniqueOrThrow({ where: { id }, include: tokenInclude });
      });
      return updated ? c.json(view(updated), 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens/{id}/rotate",
      description:
        "A new secret, shown once. The old one keeps working for `overlapHours` so apps can switch over; needs a recent sign-in.",
      request: { params: idParam, body: json(rotateTokenSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const rotated = await rotateToken(
        db,
        result.auth.user.id,
        { id, kind: "PERSONAL", ownerId: result.auth.user.id },
        c.req.valid("json").overlapHours,
        suffixes,
      );
      return rotated ? c.json(rotated, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens/{id}/rotate",
      description:
        "A new secret, shown once. The old one keeps working for `overlapHours` so apps can switch over; needs a recent sign-in.",
      request: { params: idParam, body: json(rotateTokenSchema) },
      responses: { 200: json(createdTokenSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const rotated = await rotateToken(
        db,
        result.auth.user.id,
        { id, kind: "SERVICE" },
        c.req.valid("json").overlapHours,
        suffixes,
      );
      return rotated ? c.json(rotated, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens/{id}/revoke-previous",
      request: { params: idParam },
      responses: { 200: json(okSchema), 409: json(errorSchema), 429: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const outcome = await revokePreviousAccessToken(db, result.auth.user.id, {
        id,
        kind: "SERVICE",
      });
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "no_previous") return c.json({ error: outcome }, 409);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revoke(result.auth.user.id, { id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
