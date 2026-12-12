import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { adminVerificationError, json, type RouteContext } from "../../http/context.ts";
import { normalizedIdentity } from "../../lib/security.ts";
import { pendingSelfChange, startEmailChange, verifyEmailChange } from "./email-change.ts";

const request = z
  .object({ email: z.email().max(254) })
  .strict()
  .openapi("EmailChangeRequest");
const pending = z.object({ email: z.string(), expiresAt: z.iso.datetime() });
const unauthorized = { 401: json(errorSchema), 403: json(errorSchema) };
export function registerEmailRoutes({
  app,
  db,
  config,
  mailer,
  authenticateRequest,
}: RouteContext) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/email",
      description: "The unexpired change requested from this browser session.",
      responses: {
        200: json(z.object({ pending: pending.nullable() }).openapi("EmailChangePending")),
        ...unauthorized,
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (auth.via !== "cookie" || auth.recoveryRequired)
        return c.json({ error: "forbidden" }, 403);
      const row = await pendingSelfChange(db, auth);
      return c.json(
        { pending: row ? { email: row.newEmail, expiresAt: row.expiresAt.toISOString() } : null },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/email",
      description:
        "Requires a recent Passkey or TOTP verification. Sends an eight-digit code to the new address. The account is unchanged until verified in this session.",
      request: { body: json(request) },
      responses: {
        200: json(pending.openapi("EmailChangeStarted")),
        ...unauthorized,
        400: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
        502: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (auth.via !== "cookie" || auth.recoveryRequired)
        return c.json({ error: "forbidden" }, 403);
      if (!mailer) return c.json({ error: "email_not_configured" }, 404);
      const refusal = adminVerificationError(auth);
      if (refusal) return c.json({ error: refusal }, 403);
      const result = await startEmailChange(
        db,
        config,
        mailer,
        auth,
        normalizedIdentity(c.req.valid("json").email),
      );
      switch (result.kind) {
        case "sent":
          return c.json({ email: result.email, expiresAt: result.expiresAt.toISOString() }, 200);
        case "email_unchanged":
          return c.json({ error: result.kind }, 400);
        case "concurrent_change":
        case "email_in_use":
          return c.json({ error: result.kind }, 409);
        case "rate_limited":
          return c.json({ error: result.kind }, 429);
        case "delivery_failed":
          return c.json({ error: result.kind }, 502);
        case "unauthorized":
          return c.json({ error: result.kind }, 401);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/email/verify",
      description:
        "Proves the new mailbox and ends all other browser sessions. Requests expire after ten minutes or five attempts.",
      request: { body: json(z.object({ code: z.string().regex(/^\d{8}$/) }).strict()) },
      responses: {
        200: json(z.object({ email: z.string() }).openapi("EmailChanged")),
        ...unauthorized,
        400: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (auth.via !== "cookie" || auth.recoveryRequired)
        return c.json({ error: "forbidden" }, 403);
      const result = await verifyEmailChange(db, config, mailer, auth, c.req.valid("json").code);
      if (result === "invalid_code") return c.json({ error: result }, 400);
      if (result === "email_in_use") return c.json({ error: result }, 409);
      return c.json({ email: result.email }, 200);
    },
  );
}
