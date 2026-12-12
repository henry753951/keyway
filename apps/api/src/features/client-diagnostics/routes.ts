import { LIMITS, POLICIES } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { overLimit } from "../../lib/rate-limit.ts";

/** Error reports kept per person per minute; one broken page should not flood the log. */
const reports = LIMITS.clientError;

const reportSchema = z.strictObject({
  route: z.enum([
    "/",
    "/account",
    "/account/nas",
    "/account/notifications",
    "/account/app-consents",
    "/notifications",
    "/announcements",
    "/status",
    "/security",
    "/security/passkeys",
    "/security/authenticator",
    "/security/linked",
    "/security/sessions",
    "/security/tokens",
    "/services/apps",
    "/services/routes",
    "/admin",
    "/admin/users",
    "/admin/apps",
    "/admin/routes",
    "/admin/nas",
    "/admin/tokens",
    "/admin/notifications",
    "/admin/roles",
    "/admin/sign-in",
    "/admin/sync",
    "/admin/audit",
    "/docs/gateway",
  ]),
  code: z.enum([
    "chunk_fetch_failed",
    "syntax_error",
    "uninitialized_binding",
    "undefined_reference",
    "render_failed",
  ]),
  errorName: z.enum(["Error", "TypeError", "ReferenceError", "SyntaxError", "other"]),
  build: z
    .string()
    .regex(/^\/assets\/index-[A-Za-z0-9_-]+\.js$/)
    .nullable(),
  asset: z
    .string()
    .regex(/^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/)
    .nullable(),
  online: z.boolean(),
});

const ms = z.number().int().min(0).max(600_000);
// Generate a closed vocabulary from the same policies that authorize browser requests.
// Even an all-letter username or token must never become an audit label.
const apiPaths = Object.entries(POLICIES)
  .filter(([, policy]) => policy.callers.includes("browser"))
  .map(([operation]) => operation.split(" ")[1]!.replace(/\{[^}]+\}/g, ":id"));
const diagnosticPath = z
  .enum([
    ...new Set(apiPaths),
    "/asset/script",
    "/asset/style",
    "/asset/font",
    "/asset/other",
    "/chunk/apps-page",
    "/chunk/account-section",
    "/chunk/nas-admin-page",
    "/chunk/admin-tokens-page",
    "/chunk/announcements-page",
    "/chunk/inbox-page",
    "/chunk/security-section",
    "/chunk/recovery-screen",
    "/chunk/users-page",
    "/chunk/catalog-page",
    "/chunk/sync-page",
    "/chunk/notification-log-page",
    "/chunk/status-page",
    "/chunk/roles-page",
    "/chunk/sign-in-protection-page",
    "/chunk/audit-page",
    "/chunk/gateway-docs-page",
    "/chunk/console-overview",
  ])
  .openapi("ClientDiagnosticPath");

/**
 * A request the dashboard waited on for long (≥ 4 s, or still pending at 10 s), with the
 * browser's own view of where the time went. Shapes and timings only: no IDs, queries, bodies.
 */
const slowRequestSchema = z
  .strictObject({
    kind: z.enum(["api", "chunk", "asset"]),
    method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]),
    path: diagnosticPath,
    /** The HTTP status; null while still pending or when the connection failed. */
    status: z.number().int().min(100).max(599).nullable(),
    pending: z.boolean(),
    durationMs: ms,
    /** Resource Timing phases (ms); null when the browser had no entry (pending, no TAO). */
    timing: z
      .strictObject({
        queued: ms,
        dns: ms,
        connect: ms,
        tls: ms,
        ttfb: ms,
        download: ms,
        protocol: z.enum(["http/1.0", "http/1.1", "h2", "h3", "other"]),
        /** 0: served from the HTTP cache (or a service worker) without network bytes. */
        transferSize: z.number().int().min(0).max(1_000_000_000),
      })
      .nullable(),
    serviceWorker: z.boolean(),
    visibility: z.enum(["visible", "hidden"]),
    online: z.boolean(),
    /** Requests to the same origin still open when this one was reported (this one included). */
    inflight: z.number().int().min(0).max(1000),
    /** The page it happened on, as a template. */
    page: reportSchema.shape.route,
  })
  .openapi("ClientSlowRequest");

/** Bounded diagnostics only: raw error text, stack, page data and credentials are rejected. */
export function registerClientDiagnostics({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/client-errors",
      request: {
        body: { required: true, content: { "application/json": { schema: reportSchema } } },
      },
      responses: { 200: json(okSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const detail = c.req.valid("json");
      const stored = await db.$transaction(async (tx) => {
        if (await overLimit(tx, reports, auth.user.id)) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "dashboard.route_error",
            targetType: "dashboard-route",
            targetId: detail.route,
            outcome: "reported",
            detail: { ...detail, userAgent: (c.req.header("user-agent") ?? "").slice(0, 200) },
          },
        });
        return true;
      });
      return stored ? c.json({ ok: true as const }, 200) : c.json({ error: "rate_limited" }, 429);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/client-diagnostics",
      description:
        "A slow or stalled request seen by the dashboard (at most 20 a minute per person), kept in the audit log as dashboard.slow_request.",
      request: {
        body: { required: true, content: { "application/json": { schema: slowRequestSchema } } },
      },
      responses: { 200: json(okSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const detail = c.req.valid("json");
      const stored = await db.$transaction(async (tx) => {
        if (await overLimit(tx, LIMITS.clientSlow, auth.user.id)) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "dashboard.slow_request",
            targetType: "dashboard-request",
            targetId: detail.path,
            outcome: detail.pending ? "pending" : detail.status === null ? "failed" : "slow",
            detail,
          },
        });
        return true;
      });
      return stored ? c.json({ ok: true as const }, 200) : c.json({ error: "rate_limited" }, 429);
    },
  );
}
