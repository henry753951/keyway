import { createRoute, z } from "@hono/zod-openapi";
import { Prisma } from "../../generated/prisma/client.ts";
import { createUserSchema, errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import { requestNasSync } from "../nas/sync.ts";
import { hasAdminRole, normalizedIdentity } from "../../lib/security.ts";

export const changeUsernameSchema = z
  .object({
    username: createUserSchema.shape.username,
    expectedUsername: createUserSchema.shape.username,
  })
  .strict()
  .openapi("ChangeUsername");

/** Rename only the login label; identity bindings and existing sessions retain their IDs. */
export function registerUsernameRoutes({ app, db, authenticateRequest }: RouteContext): void {
  for (const admin of [false, true]) {
    app.openapi(
      createRoute({
        method: admin ? "patch" : "post",
        path: admin ? "/api/v1/admin/users/{id}/username" : "/api/v1/me/username",
        // Only the admin path has an `{id}` placeholder, so only it declares the parameter.
        request: admin
          ? { params: z.object({ id: z.uuid() }), body: json(changeUsernameSchema) }
          : { body: json(changeUsernameSchema) },
        responses: {
          200: json(okSchema),
          400: json(errorSchema),
          401: json(errorSchema),
          403: json(errorSchema),
          404: json(errorSchema),
          409: json(errorSchema),
        },
      }),
      async (c) => {
        const auth = await authenticateRequest(c);
        if (!auth) return c.json({ error: "unauthorized" }, 401);
        if (admin && !hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
        if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
        // The admin route's `{id}` has already passed its UUID schema.
        const id = admin ? c.req.param("id") : auth.user.id;
        if (!id) return c.json({ error: "not_found" }, 404);
        const input = c.req.valid("json");
        const username = normalizedIdentity(input.username);
        // Compare the exact observed value so stale editors cannot overwrite a later rename.
        const expectedUsername = input.expectedUsername;
        try {
          const result = await db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('saml-username-nameid', 0))::text`;
            const user = await tx.user.findUnique({ where: { id }, select: { username: true } });
            if (!user) return "not_found" as const;
            if (user.username !== expectedUsername) return "username_conflict" as const;
            if (username === user.username) return "changed" as const;
            // Disabled or revoked SPs can still hold existing username-based identities.
            if (
              await tx.applicationSso.count({
                where: {
                  application: { type: "SAML" },
                  settings: { path: ["nameId"], equals: "username" },
                },
              })
            )
              return "username_saml_identity_in_use" as const;
            const changed = await tx.user.updateMany({
              where: { id, username: expectedUsername },
              data: { username },
            });
            if (changed.count !== 1) return "username_conflict" as const;
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "user.username.change",
                targetType: "user",
                targetId: id,
                outcome: "success",
                detail: { previousUsername: expectedUsername, username },
              },
            });
            return "changed" as const;
          });
          if (result === "changed") requestNasSync();
          if (result === "not_found") return c.json({ error: result }, 404);
          if (result === "username_conflict") return c.json({ error: result }, 409);
          if (result === "username_saml_identity_in_use") return c.json({ error: result }, 409);
          return c.json({ ok: true as const }, 200);
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
            return c.json({ error: "username_exists" }, 409);
          throw error;
        }
      },
    );
  }
}
