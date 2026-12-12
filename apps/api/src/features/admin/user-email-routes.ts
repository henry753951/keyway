import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, userSchema } from "../../http/contracts.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { isRecentlyVerified, json } from "../../http/context.ts";
import { hasAdminRole, normalizedIdentity } from "../../lib/security.ts";
import { MailFailure } from "../../lib/mail.ts";
import { requestNasSync } from "../nas/sync.ts";
import { emailChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

import { invalidateEmailProofs, maskEmail } from "../account/email-change.ts";
export { maskEmail };

const changeEmailSchema = z
  .object({ email: z.email().max(254), expected: z.email().max(254) })
  .openapi("ChangeUserEmail");

/**
 * An administrator sets an account's Email directly. The new address is unverified until the
 * person proves it (an email code or a mailed invite link), so OIDC `email_verified` turns
 * false. With mail configured the address is also a sign-in method, so the old address is told
 * (it may be the only one that notices), open links mailed there are revoked, and the person
 * gets an in-app notice.
 */
export function registerAdminUserEmailRoutes({
  app,
  db,
  mailer,
  authenticateRequest,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/users/{id}/email",
      description:
        "Administrators, with a recent sign-in. `expected` is the address the page showed; a different current address answers 409 concurrent_change.",
      request: { params: z.object({ id: z.uuid() }), body: json(changeEmailSchema) },
      responses: {
        200: json(userSchema),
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
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      const email = normalizedIdentity(input.email);
      const expected = normalizedIdentity(input.expected);
      let result;
      try {
        result = await db.$transaction(async (tx) => {
          // The same lock order as email codes and invites, so a code or link in flight either
          // finishes first or sees the new address.
          const [row] = await tx.$queryRaw<{ email: string }[]>`
            SELECT "email" FROM "User" WHERE "id" = ${id}::uuid AND "kind" = 'PERSON' FOR UPDATE`;
          if (!row) return { kind: "not_found" as const };
          if (row.email !== expected) return { kind: "concurrent_change" as const };
          if (row.email === email) return { kind: "unchanged" as const };
          const user = await tx.user.update({
            where: { id },
            data: { email, emailVerifiedAt: null },
            include: { roles: { include: { role: true } } },
          });
          const revokedLinks = await invalidateEmailProofs(tx, id, row.email, new Date());
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "user.email.change",
              targetType: "user",
              targetId: id,
              outcome: "success",
              detail: { from: maskEmail(row.email), to: maskEmail(email), revokedLinks },
            },
          });
          await notify(tx, emailChanged, {
            recipients: [id],
            subject: { type: "user", id },
            actorId: auth.user.id,
            data: { email },
            dedupeKey: `security.email_changed:${id}:${Date.now()}`,
          });
          return { kind: "changed" as const, user, oldEmail: row.email };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "identity_exists" }, 409);
        throw error;
      }
      if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
      if (result.kind === "concurrent_change") return c.json({ error: "concurrent_change" }, 409);
      if (result.kind === "unchanged") return c.json({ error: "unchanged" }, 400);
      const { user, oldEmail } = result;
      requestNasSync();
      if (mailer)
        try {
          await mailer.send({
            to: oldEmail,
            subject: "你的 Keyway Email 已變更",
            text: [
              `${user.displayName} 你好：`,
              "",
              `管理員把你的 Keyway 帳號 Email 改為 ${maskEmail(user.email)}，這個地址之後不會再收到登入驗證碼。`,
              "",
              "若這不是你預期的變更，請盡快聯絡管理員。",
            ].join("\n"),
            idempotencyKey: `email-change-${user.id}-${user.updatedAt.getTime()}`,
          });
        } catch (error) {
          await db.auditEvent
            .create({
              data: {
                actorId: auth.user.id,
                action: "user.email.notice",
                targetType: "user",
                targetId: user.id,
                outcome:
                  error instanceof MailFailure && error.kind !== "unknown" ? "failure" : "unknown",
                detail: { delivery: error instanceof MailFailure ? error.kind : "unknown" },
              },
            })
            .catch(() => undefined);
        }
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          emailVerified: false,
          displayName: user.displayName,
          status: user.status,
          nasTier: user.nasTier,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );
}
