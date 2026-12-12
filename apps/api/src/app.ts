import { registerRoutePlanner } from "./features/route-planner/routes.ts";
import { createGuestService } from "./features/gateway-guests/service.ts";
import { registerGuestSignInRoutes } from "./features/gateway-guests/sign-in-routes.ts";
import { guestDirectory } from "./features/gateway-guests/directory.ts";
import { registerAutomationRoutes } from "./features/automation/routes.ts";
import type { AccessTokenResolver } from "./features/cli-access/tokens.ts";
import { registerCliConfigRoutes } from "./features/cli-access/routes.ts";
import { registerCliSessionRoutes } from "./features/cli-access/sessions-routes.ts";
import { registerSignInApprovalRoutes } from "./features/auth/device-approval/approver-routes.ts";
import { registerSignInRequestRoutes } from "./features/auth/device-approval/requester-routes.ts";
import { createPushSender, type PushSender } from "./features/notifications/web-push.ts";
import { registerOnboardingRoutes } from "./features/onboarding/routes.ts";
import { registerAlertRoutes, ALERTS_PATH } from "./features/alerts/routes.ts";
import { ALERT_BODY_LIMIT } from "./features/alerts/webhook.ts";
import { registerServiceStatusRoutes } from "./features/service-status/routes.ts";
import { registerRoleRoutes } from "./features/roles/routes.ts";
import { registerAppConsentRoutes } from "./features/account/app-consent.ts";
import { createMailer, type Mailer } from "./lib/mail.ts";
import { z, createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { registerAccountIdentityRoutes } from "./features/account/identity-routes.ts";
import { registerAccountMfaRoutes } from "./features/account/mfa-routes.ts";
import { registerReauthRoutes } from "./features/account/reauth-routes.ts";
import { registerAppRouteRoutes } from "./features/app-routes/routes.ts";
import { registerRouteSsoRoutes } from "./features/app-routes/sso-link.ts";
import { registerAccountPasskeyRoutes } from "./features/account/passkey-routes.ts";
import { registerAccountRoutes } from "./features/account/routes.ts";
import { registerUsernameRoutes } from "./features/account/username-routes.ts";
import { registerEmailRoutes } from "./features/account/email-routes.ts";
import { registerAdminAppRoutes } from "./features/admin/apps-routes.ts";
import { registerAppDeletionRoutes } from "./features/admin/app-deletion.ts";
import { registerApplicationLinkRoutes } from "./features/application-links/routes.ts";
import { registerSsoRoutes } from "./features/application-sso/routes.ts";
import { registerNasRoutes } from "./features/nas/routes.ts";
import { registerNasVaultRoutes } from "./features/nas/vault.ts";
import { registerAccessTokenRoutes } from "./features/access-tokens/routes.ts";
import { registerApiTokenRoutes } from "./features/api-tokens/routes.ts";
import { apiGuard } from "./http/api-guard.ts";
import { signInProtection } from "./features/sign-in-protection/protection.ts";
import { registerSignInProtectionRoutes } from "./features/sign-in-protection/routes.ts";
import type { Verify } from "./features/sign-in-protection/turnstile.ts";
import { apiDocument } from "./http/openapi-doc.ts";
import { registerAppDirectoryRoutes } from "./features/app-directory/routes.ts";
import { registerAdminStatusRoutes } from "./features/admin/status-routes.ts";
import { registerAdminAuditRoutes } from "./features/admin/audit-routes.ts";
import { registerAdminSecurityRoutes } from "./features/admin/security-routes.ts";
import { registerAdminUserRoutes } from "./features/admin/users-routes.ts";
import { registerAdminUserEmailRoutes } from "./features/admin/user-email-routes.ts";
import { registerUserDeletionRoutes } from "./features/admin/user-deletion.ts";
import { registerIconRoutes } from "./features/application-icons/routes.ts";
import { maxIconBytes, type IconStorage } from "./features/application-icons/storage.ts";
import {
  configuredProviders,
  type OAuthProvider,
  type ProviderKey,
} from "./features/auth/oauth.ts";
import { registerMfaRoutes } from "./features/auth/mfa-routes.ts";
import { registerOAuthRoutes } from "./features/auth/oauth-routes.ts";
import { registerInviteRoutes } from "./features/invites/routes.ts";
import { registerPasskeyLoginRoutes } from "./features/auth/passkey-routes.ts";
import { registerAuthRoutes } from "./features/auth/routes.ts";
import { registerDestinationRoutes } from "./features/auth/destination.ts";
import { registerDirectoryRoutes } from "./features/directory/routes.ts";
import { registerTabBarRoutes } from "./features/tab-bar/routes.ts";
import { registerClientDiagnostics } from "./features/client-diagnostics/routes.ts";
import { registerInventoryRoutes } from "./features/inventory/routes.ts";
import { registerGateway } from "./features/gateway/gateway.ts";
import { registerNotificationRoutes } from "./features/notifications/routes.ts";
import { ANNOUNCEMENT_BODY_LIMIT, ANNOUNCEMENT_PATH } from "./features/announcements/contracts.ts";
import { registerAnnouncementRoutes } from "./features/announcements/routes.ts";
import { registerApiDocsRoutes } from "./features/api-docs/routes.ts";
import { errorSchema, okSchema } from "./http/contracts.ts";
import {
  bearerToken,
  InvalidBearerToken,
  json,
  sessionHelpers,
  type RouteContext,
} from "./http/context.ts";
import type { Config } from "./lib/config.ts";
import type { ChangeSource } from "./lib/change-listener.ts";
import type { Db } from "./lib/db.ts";

type Dependencies = {
  db: Db;
  config: Config;
  /** GitHub / Discord clients; tests pass fakes, otherwise built from the config. */
  oauthProviders?: Map<ProviderKey, OAuthProvider>;
  iconStorage?: IconStorage | null;
  /** Resend; tests pass a fake, otherwise built from the config (null: mail off). */
  mailer?: Mailer | null;
  /** Wakes waiting gateway agents on database notifications; without it they only poll. */
  changes?: ChangeSource;
  /** Cloudflare Turnstile's siteverify; tests pass a fake. */
  turnstileVerify?: Verify;
  resolveAccessToken?: AccessTokenResolver;
  sendPush?: PushSender;
};

/**
 * Keyway API: shared middleware (security headers, body limit, same-origin writes,
 * no caching), then each feature registers its routes.
 */
export function createApp({
  db,
  config,
  oauthProviders,
  iconStorage,
  mailer = createMailer(config),
  changes,
  resolveAccessToken,
  sendPush,
  turnstileVerify,
}: Dependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  const origin = new URL(config.PUBLIC_ORIGIN).origin;
  app.use("*", secureHeaders());
  const alertLimit = bodyLimit({
    maxSize: ALERT_BODY_LIMIT,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const normalLimit = bodyLimit({
    maxSize: 16_384,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const iconLimit = bodyLimit({
    maxSize: maxIconBytes,
    onError: (c) => c.json({ error: "icon_too_large" }, 413),
  });
  const announcementLimit = bodyLimit({
    maxSize: ANNOUNCEMENT_BODY_LIMIT,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  app.use("/api/v1/*", (c, next) =>
    (c.req.path === ALERTS_PATH
      ? alertLimit
      : c.req.method === "POST" &&
          /^\/api\/v1\/admin\/apps\/[^/]+(?:\/links\/[^/]+)?\/icon$/.test(c.req.path)
        ? iconLimit
        : ANNOUNCEMENT_PATH.test(c.req.path)
          ? announcementLimit
          : normalLimit)(c, next),
  );
  app.use("/api/v1/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const requestOrigin = c.req.header("origin");
      if (
        // Bearer-token only and never reads cookies, so a browser cannot be made to call them.
        c.req.path !== "/api/v1/cli/automation/challenge" &&
        c.req.path !== ALERTS_PATH &&
        !c.req.path.startsWith("/api/v1/gateway-agent/") &&
        // Authorized by a one-time token only; cookies are never read.
        c.req.path !== "/api/v1/notifications/act" &&
        // A browser cannot attach Authorization cross-origin without CORS, which Keyway never
        // grants; with an API token, cookies are ignored (authenticateRequest).
        bearerToken(c) === null &&
        requestOrigin !== origin
      )
        return c.json({ error: "invalid_origin" }, 403);
    }
    await next();
  });

  const { authenticateRequest, clearSessionCookie } = sessionHelpers(
    db,
    config,
    origin,
    resolveAccessToken,
  );
  app.use("/api/v1/*", apiGuard({ db, config, authenticateRequest }));
  const context: RouteContext = {
    app,
    db,
    config,
    origin,
    authenticateRequest,
    clearSessionCookie,
    mailer,
    protection: signInProtection({
      db,
      config,
      ...(turnstileVerify && { verify: turnstileVerify }),
    }),
  };

  app.openapi(
    createRoute({ method: "get", path: "/health", responses: { 200: json(okSchema) } }),
    (c) => c.json({ ok: true as const }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/version",
      description: "The release this API runs (null in development).",
      responses: {
        200: json(z.object({ version: z.string().nullable() }).openapi("KeywayVersion")),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      // Signed-in only: the release is nobody else's business.
      if (!(await authenticateRequest(c))) return c.json({ error: "unauthorized" }, 401);
      return c.json({ version: config.KEYWAY_VERSION ?? null }, 200);
    },
  );
  const guests = createGuestService(db, config, context.mailer);
  registerAuthRoutes(context, guests);
  registerGuestSignInRoutes(app, db, config, guests, context.protection);
  registerPasskeyLoginRoutes(context);
  registerMfaRoutes(context);
  const providers = oauthProviders ?? configuredProviders(config);
  const enabledProviders = [...providers.keys()];
  registerOAuthRoutes(context, providers);
  registerInviteRoutes(context, providers);
  registerAccountRoutes(context);
  registerUsernameRoutes(context);
  registerEmailRoutes(context);
  registerClientDiagnostics(context);
  registerAccountPasskeyRoutes(context, enabledProviders);
  registerAccountIdentityRoutes(context, enabledProviders);
  registerAccountMfaRoutes(context);
  registerAppConsentRoutes(context);
  registerReauthRoutes(context, enabledProviders);
  registerAppRouteRoutes(context, guests);
  registerRoutePlanner(app, db, config.PUBLIC_ORIGIN, authenticateRequest);
  registerAppDeletionRoutes(context);
  registerRouteSsoRoutes(context);
  registerDirectoryRoutes(context);
  registerTabBarRoutes(context);
  registerAutomationRoutes(context);
  registerCliConfigRoutes(context);
  registerCliSessionRoutes(context);
  registerAlertRoutes(context);
  registerServiceStatusRoutes(context);
  registerOnboardingRoutes(context);
  registerRoleRoutes(context);
  registerAdminUserRoutes(context);
  registerAdminUserEmailRoutes(context);
  registerUserDeletionRoutes(context);
  registerAdminSecurityRoutes(context);
  registerAdminAuditRoutes(context);
  const approvalDeps = {
    sendPush: sendPush ?? createPushSender(config),
  };
  registerSignInRequestRoutes(context, approvalDeps);
  registerSignInApprovalRoutes(context, approvalDeps);
  registerSignInProtectionRoutes(context);
  registerAdminStatusRoutes(context);
  registerInventoryRoutes(context);
  registerAdminAppRoutes(context);
  registerApplicationLinkRoutes(context);
  registerSsoRoutes(context);
  registerNasRoutes(context);
  registerNasVaultRoutes(context);
  registerAccessTokenRoutes(context);
  registerApiTokenRoutes(context);
  registerAppDirectoryRoutes(context, guestDirectory(guests));
  registerIconRoutes(context, iconStorage);
  registerDestinationRoutes(context, iconStorage);
  registerNotificationRoutes(context);
  registerAnnouncementRoutes(context);
  // The public document leaves out internal operations; the full one is exported for types.
  let publicDocument: string | null = null;
  app.get("/api/openapi.json", (c) => {
    publicDocument ??= JSON.stringify(apiDocument(app, origin, true));
    return c.body(publicDocument, 200, { "content-type": "application/json" });
  });
  registerApiDocsRoutes(app);
  registerGateway(app, config, db, guests, changes);
  app.onError((error) => {
    if (error instanceof InvalidBearerToken)
      return new Response(JSON.stringify({ error: "invalid_token" }), {
        status: 401,
        headers: {
          "content-type": "application/json",
          "cache-control": "private, no-store",
          "www-authenticate": 'Bearer error="invalid_token"',
        },
      });
    // Never sent to the client; the operator sees it in the API log.
    process.stderr.write(
      `Unhandled API error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    return new Response(JSON.stringify({ error: "internal_error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  });
  return app;
}
