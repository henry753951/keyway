import { AUTOMATION_GRANT } from "../features/automation/keys.ts";
import { useAutomationGrant } from "../features/automation/sign-in.ts";
import { errors } from "oidc-provider";
import { centralSession } from "./oidc-interaction.ts";
import { isRecentSignIn } from "../lib/security.ts";
import { isSameOriginPost } from "./same-origin.ts";
import {
  cliClientMetadata,
  CLI_CLIENT_ID,
  CLI_DEVICE_CODE_SECONDS,
} from "../features/cli-access/client.ts";
import { cliGrantUsable, cliResourceServer } from "../features/cli-access/tokens.ts";
import { cliDeviceFlow, useCliDeviceFlow } from "../features/cli-access/device-flow.ts";
import { cliPageCsp, pageNonce, usedLinkPage } from "../features/cli-access/pages.ts";
import {
  approveCliInteraction,
  claimCliRequest,
  cliBrowserConfirmation,
  cliLoginRequired,
  cliRequestKey,
  cliStepUpRequested,
  openCliRequest,
  readDecisionForm,
  useCliActivation,
  useCliHandOver,
} from "../features/cli-access/interaction.ts";
const CLI_REQUEST_SECONDS = 600;
import { createHmac } from "node:crypto";
import {
  consentOwner,
  consentOwnerInclude,
  grantConsent,
  hasConsent,
  sharedData,
  ownerName,
} from "../features/account/app-consent.ts";
import { deploymentClient } from "../features/application-sso/settings.ts";
import { sendPage } from "./oidc-interaction-response.ts";
import { consentPage } from "./pages.ts";
const firstPartyClient = (config: Config, clientId: string) =>
  Boolean(deploymentClient(config, clientId));
const requestedScopes = (scope: unknown) =>
  typeof scope === "string" ? [...new Set(scope.split(/\s+/).filter(Boolean))].sort() : ["openid"];
import { mappedAccount } from "./account-mapping.ts";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import Provider, { interactionPolicy } from "oidc-provider";
import type { ClientMetadata, Configuration, InteractionResults, JWKS } from "oidc-provider";
import { z } from "zod";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import { isTrustedProxy } from "../lib/device.ts";
import { centralSessionActive, oidcAdapter } from "./oidc-adapter.ts";
import {
  cookieFromHeader,
  isActiveSession,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";
import { loggedOutPage, logoutPage, returnApp, statusPage } from "./pages.ts";
import { oidcFailureReason } from "./sign-in-errors.ts";
import {
  decideInteraction,
  type InteractionAllowed,
  type InteractionRefusal,
} from "./oidc-interaction.ts";
import { respondToRefusal } from "./oidc-interaction-response.ts";
import { oidcClientVersions } from "../features/application-sso/settings.ts";
const clientSchema = z
  .array(
    z
      .object({
        client_id: z.string().min(1),
        redirect_uris: z.array(z.url()).min(1),
        token_endpoint_auth_method: z.enum(["none", "client_secret_basic", "client_secret_post"]),
        id_token_signed_response_alg: z.enum(["ES256", "RS256"]),
        client_secret: z.string().min(32).optional(),
      })
      .passthrough(),
  )
  .min(0);

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when OIDC is enabled`);
  return value;
}

export function createOidcProvider(config: Config, db: Db): Provider {
  const issuer = required(config.OIDC_ISSUER, "OIDC_ISSUER");
  const parsedIssuer = new URL(issuer);
  if (
    parsedIssuer.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(parsedIssuer.hostname)
  )
    throw new Error("OIDC issuer requires HTTPS");
  if (parsedIssuer.pathname !== "/" || parsedIssuer.search || parsedIssuer.hash)
    throw new Error("OIDC issuer must be an origin without a path");
  const key = Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64");
  if (key.length !== 32) throw new Error("OIDC_STORAGE_KEY must decode to 32 bytes");
  const keys = z
    .array(z.string().min(32))
    .min(2)
    .parse(JSON.parse(required(config.OIDC_COOKIE_KEYS, "OIDC_COOKIE_KEYS")));
  const jwks = z
    .object({
      keys: z
        .array(z.object({ kty: z.string(), kid: z.string(), d: z.string() }).passthrough())
        .min(1),
    })
    .parse(JSON.parse(required(config.OIDC_JWKS_JSON, "OIDC_JWKS_JSON"))) as JWKS;
  const clients = clientSchema.parse(
    JSON.parse(config.OIDC_CLIENTS_JSON ?? "[]"),
  ) as ClientMetadata[];
  if (
    clients.some((client) => client.client_id === CLI_CLIENT_ID) ||
    config.NAS_OIDC_CLIENT_ID === CLI_CLIENT_ID
  )
    throw new Error("Reserved CLI client ID");
  for (const client of clients) {
    const signingKeyType = client.id_token_signed_response_alg === "ES256" ? "EC" : "RSA";
    if (!jwks.keys.some((signingKey) => signingKey.kty === signingKeyType))
      throw new Error(`OIDC client ${client.client_id} has no matching signing key`);
    if (client.token_endpoint_auth_method !== "none" && !client.client_secret)
      throw new Error("Confidential OIDC client requires a secret");
    if (client.token_endpoint_auth_method === "none" && client.client_secret)
      throw new Error("Public OIDC client cannot have a secret");
    if (
      client.grant_types?.some(
        (grant) => grant !== "authorization_code" && grant !== "refresh_token",
      )
    )
      throw new Error("Only authorization_code and refresh_token grants are supported");
    if (
      client.grant_types?.includes("refresh_token") &&
      client.token_endpoint_auth_method === "none"
    )
      throw new Error("Refresh tokens are limited to confidential clients");
    if (client.response_types?.some((response) => response !== "code"))
      throw new Error("Only code response clients are supported");
  }
  const https = parsedIssuer.protocol === "https:";
  const adapter = oidcAdapter(db, key, config);
  const bindings = adapter("CentralSessionBinding");
  const policy = interactionPolicy.base();
  policy.get("consent")?.checks.add(
    new interactionPolicy.Check(
      "member_app_consent",
      "The person has not agreed to this member's app",
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        const clientId = ctx.oidc.client?.clientId;
        if (!accountId || !clientId || clientId === CLI_CLIENT_ID) return false;
        if (firstPartyClient(config, clientId)) return false;
        const app = await db.application.findUnique({
          where: { oidcClientId: clientId },
          include: consentOwnerInclude,
        });
        const owner = app ? consentOwner(app) : null;
        return Boolean(
          app &&
          owner &&
          !(await hasConsent(
            db,
            accountId,
            app.id,
            owner,
            requestedScopes(ctx.oidc.params?.scope),
          )),
        );
      },
    ),
  );
  const loginPrompt = policy.get("login");
  if (!loginPrompt) throw new Error("OIDC login prompt is unavailable");
  loginPrompt.checks.add(
    new interactionPolicy.Check(
      "central_session",
      "Central login is missing or no longer valid",
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        if (ctx.oidc.client?.clientId === CLI_CLIENT_ID) return cliLoginRequired(ctx, db, bindings);
        if (!accountId) return false;
        const token = readSessionCookie(ctx.req, sessionCookieName(config.PUBLIC_ORIGIN));
        if (!token) return true;
        const session = await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          select: {
            id: true,
            userId: true,
            revokedAt: true,
            expiresAt: true,
            recoveryOnly: true,
            user: { select: { status: true, mfaRecoveryRequired: true } },
          },
        });
        if (!isActiveSession(session) || session.userId !== accountId) return true;
        // The browser's existing grant keeps the central session that approved it. After a new
        // central login (logout, or a role change that revoked every session) that binding is
        // stale, and reusing the grant would issue codes no token request can redeem. Running
        // the login step again rebinds the grant to the current session.
        const clientId = ctx.oidc.client?.clientId;
        const grantId = clientId ? ctx.oidc.session?.grantIdFor(clientId) : undefined;
        if (!grantId) return false;
        const binding = await bindings.find(grantId);
        return binding?.sessionId !== session.id;
      },
    ),
  );
  const configuration: Configuration = {
    adapter,
    // Clients come from the adapter (Application rows and OIDC_CLIENTS_JSON).
    clients: [
      {
        ...cliClientMetadata,
        grant_types: [
          ...(cliClientMetadata.grant_types ?? []),
          ...(config.AUTOMATION_ENABLED ? [AUTOMATION_GRANT] : []),
        ],
        id_token_signed_response_alg: jwks.keys.some((k) => k.kty === "EC") ? "ES256" : "RS256",
      },
    ],
    jwks,
    cookies: {
      names: {
        session: https ? "__Host-keyway_oidc" : "keyway_oidc_dev",
        interaction: https ? "__Host-keyway_interaction" : "keyway_interaction_dev",
        // oidc-provider scopes this cookie to /auth/:uid; __Host- requires Path=/.
        resume: https ? "__Secure-keyway_resume" : "keyway_resume_dev",
      },
      keys,
      long: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
      short: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      revocation: { enabled: true },
      introspection: {
        enabled: true,
        allowedPolicy: async (_ctx, client, token) =>
          // oidc-provider's default.
          token.clientId !== CLI_CLIENT_ID &&
          !(client.clientAuthMethod === "none" && token.clientId !== client.clientId),
      },
      deviceFlow: cliDeviceFlow(config, db, issuer),
      resourceIndicators: {
        enabled: true,
        defaultResource: (_ctx, _client, oneOf) => oneOf,
        useGrantedResource: () => false,
        getResourceServerInfo: async (_ctx, resource, client) => {
          const server = cliResourceServer(config, resource, client.clientId);
          if (!server) throw new errors.InvalidTarget();
          return server;
        },
      },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource: async (ctx, form) => {
          const nonce = randomBytes(16).toString("base64");
          // Browsers apply form-action to the redirect after the POST too, so the registered
          // return address (already validated by oidc-provider) must be allowed as well.
          const returnTo = ctx.oidc.session?.state?.postLogoutRedirectUri;
          const returnOrigin = typeof returnTo === "string" ? new URL(returnTo).origin : "";
          ctx.set(
            "Content-Security-Policy",
            `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'self' ${returnOrigin}; base-uri 'none'; frame-ancestors 'none'`.replace(
              "'self' ;",
              "'self';",
            ),
          );
          ctx.body = logoutPage(form, nonce);
        },
        postLogoutSuccessSource: async (ctx) => {
          ctx.set(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
          );
          ctx.body = loggedOutPage(config.PUBLIC_ORIGIN);
        },
      },
    },
    extraClientMetadata: {
      properties: ["require_pkce"],
      validator: (_ctx, _key, value, metadata) => {
        if (value !== undefined && typeof value !== "boolean")
          throw new Error("Invalid PKCE policy");
        if (
          value === false &&
          (metadata.token_endpoint_auth_method === "none" ||
            !metadata.client_secret ||
            !metadata.redirect_uris?.length ||
            metadata.redirect_uris.some((uri) => new URL(uri).protocol !== "https:"))
        )
          throw new Error("Disabling PKCE requires a confidential HTTPS client");
      },
    },
    extraParams: ["device_name"],
    rotateRefreshToken: (ctx) => ctx.oidc.client?.clientId === CLI_CLIENT_ID,
    pkce: { required: (_ctx, client) => client.metadata().require_pkce !== false },
    // Refresh tokens let confidential first-party apps renew their short sessions without a
    // browser round trip. Each use re-checks the bound central session (findAccount), so
    // central logout, revocation, disabling or role removal still cut access within minutes.
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    // Lifetime is governed by the central-session binding, not the IdP's own cookie session.
    expiresWithSession: async () => false,
    ttl: {
      RefreshToken: CENTRAL_BINDING_SECONDS,
      AccessToken: 300,
      AuthorizationCode: 60,
      IdToken: 300,
      Grant: CENTRAL_BINDING_SECONDS,
      Session: 3600,
      Interaction: CLI_REQUEST_SECONDS,
      DeviceCode: CLI_DEVICE_CODE_SECONDS,
    },
    renderError: async (ctx, out) => {
      ctx.type = "html";
      ctx.set("Cache-Control", "no-store");
      ctx.set(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      );
      // The app the request named: its own way back, and for a client oidc-provider refused,
      // whether it is disabled or not registered at all.
      const params = ctx.oidc?.params as
        | { client_id?: unknown; redirect_uri?: unknown }
        | undefined;
      const named = ctx.oidc?.client?.clientId ?? params?.client_id;
      const app =
        typeof named === "string" && named.length <= 200
          ? await db.application
              .findUnique({
                where: { oidcClientId: named },
                select: {
                  name: true,
                  url: true,
                  enabled: true,
                  sso: { select: { revokedAt: true } },
                },
              })
              .catch(() => null)
          : null;
      ctx.body = statusPage(
        "登入無法完成",
        oidcFailureReason(
          out,
          params,
          app && { enabled: app.enabled, revoked: Boolean(app.sso?.revokedAt) },
        ),
        config.PUBLIC_ORIGIN,
        returnApp(app),
      );
    },
    claims: {
      openid: config.OIDC_ACCOUNT_MAPPINGS_JSON ? ["sub", "username", "groups"] : ["sub"],
      profile: ["name", "preferred_username"],
      email: ["email", "email_verified"],
      roles: ["roles"],
    },
    findAccount: async (ctx, subject, token) => {
      const clientId = ctx.oidc.client?.clientId;
      if (!clientId) return undefined;
      // Tokens are only as good as the central session that approved the grant.
      if (token && "grantId" in token && typeof token.grantId === "string") {
        const usable =
          clientId === CLI_CLIENT_ID
            ? await cliGrantUsable(
                ctx,
                db,
                bindings,
                token.grantId,
                subject,
                config.AUTOMATION_ENABLED,
              )
            : await centralSessionActive(db, bindings, token.grantId, subject);
        if (!usable) return undefined;
      }
      if (clientId === CLI_CLIENT_ID) return cliAccount(db, subject, config.AUTOMATION_ENABLED);
      const [user, app] = await Promise.all([
        db.user.findUnique({
          where: { id: subject },
          include: { roles: { include: { role: true } } },
        }),
        db.application.findUnique({
          where: { oidcClientId: clientId },
          include: {
            roles: { include: { role: true } },
            ...consentOwnerInclude,
          },
        }),
      ]);
      if (
        !user ||
        user.status !== "ACTIVE" ||
        user.mfaRecoveryRequired ||
        !app ||
        !app.enabled ||
        app.type !== "OIDC"
      )
        return undefined;
      const roles = new Set(user.roles.map((row) => row.role.key));
      if (!app.roles.some((rule) => roles.has(rule.role.key))) return undefined;
      // Apps owned by a non-administrator learn only the roles that admit someone to them,
      // not the person's full role list (e.g. who is a Keyway administrator).
      const owner = consentOwner(app);
      const ownedByMember = owner !== null;
      if (
        token &&
        owner &&
        !firstPartyClient(config, clientId) &&
        !(await hasConsent(db, user.id, app.id, owner, requestedScopes(token.scope)))
      )
        return undefined;
      const admitting = new Set(app.roles.map((rule) => rule.role.key));
      const appRoles = [...roles].filter((role) => !ownedByMember || admitting.has(role));
      if (appRoles.length === 0) return undefined;
      const mapped = mappedAccount(config.OIDC_ACCOUNT_MAPPINGS_JSON, app, user.id, roles);
      if (mapped === null) return undefined;
      const nasAccount = app.requiresNasAccount
        ? await db.nasAccount.findUnique({ where: { userId: user.id } })
        : null;
      if (
        app.requiresNasAccount &&
        (!nasAccount ||
          nasAccount.status !== "ACTIVE" ||
          nasAccount.nasUid === null ||
          user.nasTier !== nasAccount.tier)
      )
        return undefined;
      const allowIdTokenEmail =
        user.emailVerifiedAt !== null &&
        app.ownerId === null &&
        app.ownerRoleId === null &&
        !app.requiresNasAccount &&
        config.OIDC_ID_TOKEN_EMAIL_JSON?.some(
          (entry) => entry.applicationId === app.id && entry.clientId === clientId,
        ) &&
        ctx.oidc.client?.scope?.split(" ").includes("email");
      return {
        accountId: user.id,
        claims: async (use, scope, mask, rejected) => {
          // oidc-provider uses this per-issuance mask after filtering the ordinary
          // openid claims. Never broaden the global scope or another client's token.
          if (
            allowIdTokenEmail &&
            use === "id_token" &&
            scope.split(" ").includes("email") &&
            ctx.oidc.entities.Grant?.getOIDCScopeFiltered(["email"]) === "email" &&
            !rejected.includes("email") &&
            !rejected.includes("email_verified")
          ) {
            mask.email ??= null;
            mask.email_verified ??= null;
          }
          return {
            sub: user.id,
            email: user.email,
            email_verified: Boolean(user.emailVerifiedAt),
            name: user.displayName,
            preferred_username: mapped?.username ?? nasAccount?.username ?? user.username,
            ...mapped,
            roles: appRoles,
          };
        },
      };
    },
    interactions: { policy, url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
  };
  const provider = new Provider(issuer, configuration);
  provider.proxy = config.TRUST_PROXY;
  useCliDeviceFlow(provider, config, db, issuer);
  if (config.AUTOMATION_ENABLED) useAutomationGrant(provider, config, db, bindings);
  useCliActivation(provider, db, bindings);
  useCliHandOver(provider, config);
  // Signing out of an app signs out everywhere: once oidc-provider has ended its own session
  // and revoked the grants, the central Keyway session behind this browser ends too.
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route !== "end_session_confirm" || ctx.status !== 303) return;
    const token = readSessionCookie(ctx.req, sessionCookieName(config.PUBLIC_ORIGIN));
    if (token)
      await db.session.updateMany({
        where: { tokenHash: sessionDigest(token), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    ctx.append(
      "Set-Cookie",
      `${sessionCookieName(config.PUBLIC_ORIGIN)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`,
    );
  });
  provider.use(async (ctx, next) => {
    const headers = ctx.req.headers;
    if (
      !isTrustedProxy(ctx.req.socket.remoteAddress, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS)
    ) {
      for (const name of [
        "forwarded",
        "x-forwarded-proto",
        "x-forwarded-host",
        "x-forwarded-port",
        "x-forwarded-for",
        "cf-connecting-ip",
      ])
        delete headers[name];
    } else {
      // Koa reads XFF; collapse it to the verified Cloudflare visitor (or local last hop).
      const forwardedFor = headers["x-forwarded-for"];
      const visitor =
        headers["cf-connecting-ip"] ??
        (typeof forwardedFor === "string" ? forwardedFor.split(",").at(-1)?.trim() : undefined);
      if (typeof visitor === "string" && isIP(visitor)) headers["x-forwarded-for"] = visitor;
      else delete headers["x-forwarded-for"];
    }
    await next();
  });
  return provider;
}

/** Records which central session approved an OIDC grant (stored beside provider artifacts). */
export const CENTRAL_BINDING_SECONDS = 60 * 60 * 24 * 30;

function readSessionCookie(req: IncomingMessage, name: string): string | undefined {
  return cookieFromHeader(req.headers.cookie, name);
}

/** The adapter for grant ↔ central-session bindings (shared by the IdP and the API resolver). */
export function centralSessionBindings(config: Config, db: Db) {
  return oidcAdapter(
    db,
    Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64"),
  )("CentralSessionBinding");
}

export function createOidcServer(
  config: Config,
  db: Db,
  provider: Provider = createOidcProvider(config, db),
) {
  const bindings = centralSessionBindings(config, db);
  const issuer = new URL(required(config.OIDC_ISSUER, "OIDC_ISSUER"));
  const callback = provider.callback();

  /**
   * Completes an allowed interaction: the grant for this central session (a grant approved by
   * an earlier session is discarded, never rebound), then oidc-provider's redirect back to the
   * app. Returns a refusal only when the stored grant does not match.
   */
  async function finishSignIn(
    req: IncomingMessage,
    res: ServerResponse,
    allowed: InteractionAllowed,
  ): Promise<InteractionRefusal | null> {
    const { details, session, clientId } = allowed;
    const result: InteractionResults = {};
    if (allowed.prompt === "login")
      result.login = {
        accountId: session.userId,
        amr: [session.authMethod.toLowerCase()],
        ts: Math.floor(session.verifiedAt.getTime() / 1000),
        remember: false,
      };
    // A grant approved by an earlier (ended) central session is discarded with all of its
    // tokens rather than rebound, so revoked tokens never become valid again.
    const previous = details.grantId ? await bindings.find(details.grantId) : undefined;
    const reusable = Boolean(details.grantId) && previous?.sessionId === session.id;
    if (details.grantId && !reusable)
      // Keep the running interaction, which carries the same grant id.
      await db.oidcArtifact.deleteMany({
        where: { grantId: details.grantId, kind: { not: "Interaction" } },
      });
    const grant = reusable
      ? await provider.Grant.find(details.grantId!)
      : new provider.Grant({ accountId: session.userId, clientId });
    if (!grant || grant.accountId !== session.userId || grant.clientId !== clientId)
      return { kind: "invalid_grant", back: allowed.back };
    grant.addOIDCScope(typeof details.params.scope === "string" ? details.params.scope : "openid");
    const grantId = await grant.save();
    result.consent = { grantId };
    await bindings.upsert(grantId, { grantId, sessionId: session.id }, CENTRAL_BINDING_SECONDS);
    await provider.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
    return null;
  }

  return createServer((req, res) =>
    oidcClientVersions.run(new Map(), async () => {
      const path = req.url ?? "/";
      if (!/^\/interaction\/[A-Za-z0-9_-]+$/.test(path)) return callback(req, res);
      const context = { publicOrigin: config.PUBLIC_ORIGIN, returnTo: `${issuer.origin}${path}` };
      try {
        if (req.method !== "GET" && req.method !== "POST")
          return respondToRefusal(res, { kind: "method_not_allowed" }, context);
        const details = await provider.interactionDetails(req, res);
        const clientId = details.params.client_id;
        if (clientId === CLI_CLIENT_ID) {
          const session = await centralSession(db, req, config.PUBLIC_ORIGIN);
          if (!isActiveSession(session))
            return respondToRefusal(res, { kind: "login_needed" }, context);
          if (req.method === "POST" && !isSameOriginPost(req.headers, issuer.origin))
            return sendPage(
              res,
              403,
              statusPage("無法完成登入", "請重新啟動登入。", config.PUBLIC_ORIGIN),
            );
          if (
            !["login", "consent"].includes(details.prompt.name) ||
            (details.prompt.name !== "login" && details.session?.accountId !== session.userId)
          )
            return respondToRefusal(res, { kind: "invalid_request" }, context);
          const stepUp = await cliStepUpRequested(provider, details);
          if (stepUp && !isRecentSignIn(session.verifiedAt)) {
            res.writeHead(303, {
              location:
                context.publicOrigin + "/reauth?returnTo=" + encodeURIComponent(context.returnTo),
              "cache-control": "no-store",
            });
            return res.end();
          }
          // The device flow already showed its confirmation on /device; the browser flow shows
          // it here. Nothing is created until 核准 is posted from this origin.
          if (typeof details.deviceCode !== "string") {
            // One link, one decision: after 核准 or 拒絕 the same link only says it was used.
            const requestKey = cliRequestKey(details.params);
            const form = req.method === "POST" ? await readDecisionForm(req) : null;
            const decision = form?.decision ?? null;
            if (req.method === "POST" && decision !== "approve" && decision !== "deny")
              return respondToRefusal(res, { kind: "invalid_request" }, context);
            const usable =
              req.method === "GET"
                ? await openCliRequest(bindings, requestKey, CLI_REQUEST_SECONDS)
                : await claimCliRequest(bindings, requestKey, CLI_REQUEST_SECONDS);
            if (!usable) {
              const nonce = pageNonce();
              res.writeHead(410, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                "content-security-policy": cliPageCsp(nonce),
                "x-content-type-options": "nosniff",
              });
              return res.end(usedLinkPage({ portalOrigin: config.PUBLIC_ORIGIN, nonce }));
            }
            if (req.method === "GET") {
              const page = cliBrowserConfirmation(
                req,
                config,
                details,
                path,
                session.user.username,
                stepUp,
              );
              res.writeHead(200, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                "content-security-policy": page.csp,
                "x-content-type-options": "nosniff",
              });
              return res.end(page.html);
            }
            if (decision === "deny") {
              await provider.interactionFinished(
                req,
                res,
                { error: "access_denied", error_description: "End-User denied the CLI sign-in" },
                { mergeWithLastSubmission: false },
              );
              return;
            }
          }
          const result = await approveCliInteraction(
            { provider, config, bindings },
            req,
            details,
            session,
          );
          await provider.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
          return;
        }
        const outcome = await decideInteraction(db, {
          req,
          publicOrigin: config.PUBLIC_ORIGIN,
          issuerOrigin: issuer.origin,
          mappings: config.OIDC_ACCOUNT_MAPPINGS_JSON,
          details: async () => details,
        });
        if (outcome.kind === "allowed" && !firstPartyClient(config, outcome.clientId)) {
          const { app, session, details } = outcome;
          const owner = consentOwner(app);
          const scopes = requestedScopes(details.params.scope);
          if (owner && !(await hasConsent(db, session.userId, app.id, owner, scopes))) {
            const binding = createHmac(
              "sha256",
              required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"),
            )
              .update(JSON.stringify([path, session.id, app.id, owner, scopes]))
              .digest("hex");
            if (req.method === "GET")
              return sendPage(
                res,
                200,
                consentPage({
                  appName: app.name,
                  owner: ownerName(app),
                  shared: sharedData(scopes.join(" ")),
                  action: path,
                  binding,
                }),
              );
            if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded")
              return respondToRefusal(res, { kind: "cross_site" }, context);
            let raw = "";
            for await (const chunk of req) {
              raw += String(chunk);
              if (raw.length > 1024) return respondToRefusal(res, { kind: "expired" }, context);
            }
            const form = new URLSearchParams(raw);
            if (form.get("binding") !== binding)
              return respondToRefusal(res, { kind: "expired" }, context);
            if (form.get("decision") === "deny")
              return provider.interactionFinished(
                req,
                res,
                { error: "access_denied" },
                { mergeWithLastSubmission: false },
              );
            if (form.get("decision") !== "allow")
              return respondToRefusal(res, { kind: "expired" }, context);
            await grantConsent(db, session.userId, app.id, owner, scopes);
          }
        }
        const refusal =
          outcome.kind === "allowed" ? await finishSignIn(req, res, outcome) : outcome;
        if (refusal) respondToRefusal(res, refusal, context);
      } catch {
        respondToRefusal(res, { kind: "expired" }, context);
      }
    }),
  );
}

/** The CLI acts with all of the person's roles, like their own browser session. */
async function cliAccount(db: Db, subject: string, automation: boolean) {
  const user = await db.user.findUnique({
    where: { id: subject },
    include: { roles: { include: { role: true } } },
  });
  if (!user || user.status !== "ACTIVE" || user.mfaRecoveryRequired) return undefined;
  const roles = user.roles.map((row) => row.role.key);
  if (user.kind === "AUTOMATION" && (!automation || roles.includes("admin"))) return undefined;
  return {
    accountId: user.id,
    claims: async () => ({
      sub: user.id,
      email: user.email,
      email_verified: Boolean(user.emailVerifiedAt),
      name: user.displayName,
      preferred_username: user.username,
      roles,
    }),
  };
}
