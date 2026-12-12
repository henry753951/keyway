import { createRoute, z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { previewAccess, type PreviewSubject } from "./access-preview.ts";
import { accountActive, memberRoles } from "./member-access.ts";
import { signedPolicy } from "./config-compiler.ts";
import type { RouteRecord } from "./store.ts";

const idParam = z.object({ id: z.uuid() });

export const accessPreviewInputSchema = z
  .object({
    /** A member by id, anyone by email (a member's email counts as that member), or nobody. */
    who: z.union([
      z.object({ userId: z.uuid() }).strict(),
      z.object({ email: z.email().max(254) }).strict(),
      z.object({ anonymous: z.literal(true) }).strict(),
    ]),
    path: z.string().min(1).max(2048).default("/"),
    method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).default("GET"),
  })
  .strict()
  .openapi("AccessPreviewInput");

export const accessPreviewSchema = z
  .object({
    outcome: z.enum([
      "allowed",
      "allowed_anonymous",
      "sign_in_required",
      "token_required",
      "denied",
    ]),
    identity: z.boolean(),
    requirement: z.string(),
    audience: z.string(),
    rule: z.object({ id: z.uuid(), prefix: z.string(), methods: z.array(z.string()) }).nullable(),
    /** Fixed codes, in the order they were decided. */
    reasons: z.array(z.string()),
    /** Who was checked, as Keyway knows them. */
    subject: z.object({
      kind: z.enum(["anonymous", "member", "guest"]),
      name: z.string().nullable(),
    }),
  })
  .openapi("AccessPreview");

export const sessionsRevokedSchema = z
  .object({ ok: z.literal(true), members: z.number().int(), guests: z.number().int() })
  .openapi("RouteSessionsRevoked");

/** The external-person side of a preview (gateway access v2 phase 3 plugs it in). */
export type GuestPreview = (
  tx: Prisma.TransactionClient | RouteContext["db"],
  route: RouteRecord,
  email: string,
) => Promise<{ admitted: boolean; reason: string }>;

/** 存取預覽 and 「登出所有人」 for one route. */
export function registerAccessRoutes(
  { app, db }: RouteContext,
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
    guestPreview: GuestPreview;
    revokeGuestSessions: (routeId: string) => Promise<number>;
  },
): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/access-preview",
      description:
        "What the gateway would decide for this person, path and method right now, with the reasons in order. Uses the same rule matcher as the gateway.",
      request: { params: idParam, body: json(accessPreviewInputSchema) },
      responses: {
        200: json(accessPreviewSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const route = await helpers.manageableRoute(db, result.auth, id);
      if (!route) return c.json({ error: "not_found" }, 404);
      const roles = memberRoles(
        route,
        route.application.roles.map((row) => row.role.key),
      );
      let subject: PreviewSubject = { kind: "anonymous" };
      let name: string | null = null;
      if ("userId" in input.who || "email" in input.who) {
        const user = await db.user.findFirst({
          where:
            "userId" in input.who
              ? { id: input.who.userId }
              : { email: { equals: input.who.email, mode: "insensitive" } },
          include: { roles: { include: { role: true } } },
        });
        if (user) {
          name = user.displayName;
          subject = {
            kind: "member",
            active: accountActive(user),
            roles: user.roles.map((row) => row.role.key),
          };
        } else if ("email" in input.who) {
          name = input.who.email.toLowerCase();
          subject = { kind: "guest", ...(await helpers.guestPreview(db, route, name)) };
        } else return c.json({ error: "user_not_found" }, 404);
      }
      const preview = previewAccess(
        { enabled: route.enabled, ...signedPolicy(route) },
        roles,
        subject,
        input.path.startsWith("/") ? input.path : `/${input.path}`,
        input.method,
      );
      return c.json({ ...preview, subject: { kind: subject.kind, name } }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/sessions/revoke",
      description:
        "「登出所有人」: ends every member and external person's session on this app at once; they sign in again on the next visit.",
      request: { params: idParam },
      responses: {
        200: json(sessionsRevokedSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const route = await helpers.manageableRoute(db, result.auth, id);
      if (!route) return c.json({ error: "not_found" }, 404);
      const members = await db.gatewaySession.deleteMany({ where: { routeId: id } });
      const guests = await helpers.revokeGuestSessions(id);
      await db.auditEvent.create({
        data: {
          actorId: result.auth.user.id,
          action: "app_route.sessions_revoke",
          targetType: "app_route",
          targetId: id,
          outcome: "success",
          detail: { members: members.count, guests },
        },
      });
      return c.json({ ok: true as const, members: members.count, guests }, 200);
    },
  );
}
