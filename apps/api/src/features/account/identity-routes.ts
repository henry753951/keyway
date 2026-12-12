import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, identitySchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { providerKeys, type ProviderKey } from "../auth/oauth.ts";
import { removeSignInMethod } from "./remove-sign-in-method.ts";

const keyOf = { GITHUB: "github", DISCORD: "discord" } as const;

/** The signed-in person's linked GitHub / Discord accounts. Linking starts in the OAuth routes. */
export function registerAccountIdentityRoutes(
  { app, db, mailer, authenticateRequest }: RouteContext,
  enabledProviders: ProviderKey[],
): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/identities",
      responses: { 200: json(z.array(identitySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const identities = await db.externalIdentity.findMany({
        where: { userId: auth.user.id },
        orderBy: { provider: "asc" },
      });
      return c.json(
        identities.map((identity) => ({
          provider: keyOf[identity.provider],
          username: identity.username,
          createdAt: identity.createdAt.toISOString(),
          lastUsedAt: identity.lastUsedAt?.toISOString() ?? null,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/identities/{provider}/unlink",
      request: { params: z.object({ provider: z.enum(providerKeys) }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const { provider } = c.req.valid("param");
      const result = await removeSignInMethod(
        db,
        auth.user.id,
        { kind: "identity", provider },
        enabledProviders,
        mailer !== null,
        auth.sessionId,
      );
      if (result === "last_sign_in_method") return c.json({ error: result }, 403);
      return result === "removed"
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
