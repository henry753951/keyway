import { overLimit } from "../../lib/rate-limit.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { isRecentlyVerified, json, type RouteContext } from "../../http/context.ts";
import { API_SCOPES, SCOPE_LABELS } from "../../lib/api-policy.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  API_TOKEN_DEFAULT_DAYS,
  API_TOKEN_MAX_DAYS,
  API_TOKENS_PER_USER,
  apiTokenInclude,
  apiTokenSchema,
  apiTokenView,
  createApiToken,
  createdApiTokenSchema,
  newApiTokenSchema,
  revokeApiToken,
  revokePreviousApiToken,
  rotateApiToken,
  rotateApiTokenSchema,
} from "./tokens.ts";

const scopeInfoSchema = z
  .object({ scope: z.enum(API_SCOPES), label: z.string(), detail: z.string() })
  .openapi("ApiScopeInfo");
const apiTokenListSchema = z
  .object({
    items: z.array(apiTokenSchema),
    /** The scopes a new token may have, in order, with what each allows. */
    scopes: z.array(scopeInfoSchema),
    maxDays: z.number().int(),
    defaultDays: z.number().int(),
    maxActive: z.number().int(),
  })
  .openapi("ApiTokenList");
const idParam = z.object({ id: z.uuid() });
const scopes = API_SCOPES.map((scope) => ({ scope, ...SCOPE_LABELS[scope] }));

/**
 * Personal API tokens. A person creates them for themself after 確認是你本人, sees the secret
 * once, rotates and revokes them; administrators see everyone's (never a secret) and revoke.
 * The guard refuses API tokens on all of these (no scope), so a token never makes another.
 */
export function registerApiTokenRoutes({ app, db, authenticateRequest }: RouteContext): void {
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    429: json(errorSchema),
  };
  const meta = { scopes, maxDays: API_TOKEN_MAX_DAYS, defaultDays: API_TOKEN_DEFAULT_DAYS };

  async function signedIn(c: Context, admin: boolean) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (admin && !hasAdminRole(auth))
      return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/api-tokens",
      description: "My API tokens (active and ended), newest first.",
      responses: { 200: json(apiTokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const items = await db.apiToken.findMany({
        where: { userId: result.auth.user.id },
        orderBy: { createdAt: "desc" },
        include: apiTokenInclude,
        take: 100,
      });
      return c.json(
        { items: items.map(apiTokenView), ...meta, maxActive: API_TOKENS_PER_USER },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/api-tokens",
      description:
        "Creates an API token; the secret is in the answer only. Needs a recent identity check. 409 `too_many_tokens` at the active-token cap.",
      request: { body: json(newApiTokenSchema) },
      responses: { 200: json(createdApiTokenSchema), 409: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      const created = await createApiToken(db, result.auth.user.id, c.req.valid("json"));
      return created ? c.json(created, 200) : c.json({ error: "too_many_tokens" }, 409);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/api-tokens/{id}/rotate",
      description:
        "A new secret, shown once. The old one keeps working for `overlapHours` (0–24); needs a recent identity check.",
      request: { params: idParam, body: json(rotateApiTokenSchema) },
      responses: { 200: json(createdApiTokenSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      if (!isRecentlyVerified(result.auth)) return c.json({ error: "recent_login_required" }, 403);
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const rotated = await rotateApiToken(
        db,
        result.auth.user.id,
        { id: c.req.valid("param").id, userId: result.auth.user.id },
        c.req.valid("json").overlapHours,
      );
      return rotated ? c.json(rotated, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/api-tokens/{id}/revoke-previous",
      request: { params: idParam },
      responses: { 200: json(okSchema), 409: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      if (await overLimit(db, LIMITS.tokenRotation, result.auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const outcome = await revokePreviousApiToken(db, result.auth.user.id, {
        id,
        userId: result.auth.user.id,
      });
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "no_previous") return c.json({ error: outcome }, 409);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/api-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revokeApiToken(db, result.auth.user.id, { id, userId: result.auth.user.id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/api-tokens",
      description: "Everyone's active API tokens and those ended in the last 30 days.",
      responses: { 200: json(apiTokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const since = new Date(Date.now() - 30 * 86_400_000);
      const items = await db.apiToken.findMany({
        where: {
          OR: [{ revokedAt: null, expiresAt: { gt: since } }, { revokedAt: { gt: since } }],
        },
        orderBy: { createdAt: "desc" },
        include: apiTokenInclude,
        take: 500,
      });
      return c.json(
        { items: items.map(apiTokenView), ...meta, maxActive: API_TOKENS_PER_USER },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/api-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      return (await revokeApiToken(db, result.auth.user.id, { id: c.req.valid("param").id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
