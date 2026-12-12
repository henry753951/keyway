import { LIMITS } from "../../lib/api-policy.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as oauth from "oauth4webapi";
import {
  errorSchema,
  oauthProviderSchema,
  oauthRedirectSchema,
  startOAuthSchema,
} from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { equalHex, isSafeReturnPath, sessionDigest } from "../../lib/security.ts";
import { renewVerification, SessionEnded } from "../account/renew-verification.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { clientInfo } from "../../lib/device.ts";
import { applySignIn, prepareSignIn } from "./sign-in.ts";
import { acceptInviteWithIdentity } from "../invites/accept.ts";
import { linkedAccountChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import {
  providerEnum,
  providerKeys,
  type OAuthProvider,
  type ProviderKey,
  type ProviderProfile,
} from "./oauth.ts";

export const STATE_SECONDS = 600;
export const OAUTH_COOKIE_PATH = "/api/v1/auth/oauth";
/** The cookie that binds an OAuth round trip to this browser. */
export const oauthStateCookie = (origin: string) =>
  origin.startsWith("https:") ? "__Secure-keyway_oauth" : "keyway_oauth";
const providerParam = z.object({ provider: z.enum(providerKeys) });

/**
 * GitHub / Discord: sign in with an already linked account, link one to the signed-in
 * account, or re-verify the signed-in session with its linked account. Accounts are matched by the provider's stable ID only, never by email, and an
 * unlinked provider account can neither sign in nor create an account.
 */
export function registerOAuthRoutes(
  { app, db, config, origin, authenticateRequest, protection }: RouteContext,
  providers: Map<ProviderKey, OAuthProvider>,
): void {
  const stateCookie = oauthStateCookie(origin);
  const cookiePath = OAUTH_COOKIE_PATH;
  const popupCookie = origin.startsWith("https:")
    ? "__Secure-keyway_oauth_popup"
    : "keyway_oauth_popup";
  const popupValue = (value: string | undefined) =>
    value && /^[A-Za-z0-9_-]{22,64}$/.test(value) ? value : undefined;

  /** Back to the dashboard with a result the page can show; never a JSON body. */
  const backTo = (c: Context, path: string, params: Record<string, string | undefined>) => {
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
    return c.redirect(url.toString(), 302);
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/oauth/providers",
      responses: { 200: json(z.array(oauthProviderSchema)) },
    }),
    (c) =>
      c.json(
        providerKeys.map((provider) => ({ provider, configured: providers.has(provider) })),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/oauth/{provider}/start",
      request: { params: providerParam, body: json(startOAuthSchema) },
      responses: {
        200: json(oauthRedirectSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const { provider: key } = c.req.valid("param");
      const { purpose, returnTo, popup } = c.req.valid("json");
      const provider = providers.get(key);
      if (!provider) return c.json({ error: "provider_not_configured" }, 404);

      let binding: { userId: string; sessionId: string } | null = null;
      if (purpose === "link") {
        const auth = await authenticateRequest(c);
        if (!auth) return c.json({ error: "unauthorized" }, 401);
        // Same rule as registering a Passkey: linking a sign-in method needs a recent sign-in.
        if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
        const existing = await db.externalIdentity.count({
          where: { userId: auth.user.id, provider: providerEnum[key] },
        });
        if (existing) return c.json({ error: "already_linked" }, 409);
        binding = { userId: auth.user.id, sessionId: auth.sessionId };
      }
      if (purpose === "reauth") {
        // Re-verification: any signed-in session, with this provider already linked to it.
        const auth = await authenticateRequest(c);
        if (!auth) return c.json({ error: "unauthorized" }, 401);
        const linked = await db.externalIdentity.count({
          where: { userId: auth.user.id, provider: providerEnum[key] },
        });
        if (!linked) return c.json({ error: "not_linked" }, 409);
        binding = { userId: auth.user.id, sessionId: auth.sessionId };
      }

      const address = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress;
      if (await overLimit(db, LIMITS.oauthStart, sourceKey(address)))
        return c.json({ error: "rate_limited" }, 429);
      const recent = await db.oAuthState.count({
        where: { createdAt: { gt: new Date(Date.now() - 60_000) } },
      });
      if (recent >= 300) return c.json({ error: "rate_limited" }, 429);

      const state = oauth.generateRandomState();
      const codeVerifier = oauth.generateRandomCodeVerifier();
      await db.oAuthState.create({
        data: {
          stateHash: sessionDigest(state),
          provider: providerEnum[key],
          purpose: purpose === "link" ? "LINK" : purpose === "reauth" ? "REAUTH" : "LOGIN",
          userId: binding?.userId ?? null,
          sessionId: binding?.sessionId ?? null,
          codeVerifier,
          returnTo:
            purpose === "login"
              ? (returnTo ?? null)
              : purpose === "reauth" && returnTo && isSafeReturnPath(returnTo)
                ? returnTo
                : null,
          expiresAt: new Date(Date.now() + STATE_SECONDS * 1000),
        },
      });
      // Binds the round trip to this browser, so a forged callback cannot sign someone in.
      setCookie(c, stateCookie, state, {
        path: cookiePath,
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: STATE_SECONDS,
      });
      // Only names the popup's result for its opener; the state cookie still guards the trip.
      if (popup)
        setCookie(c, popupCookie, popup, {
          path: cookiePath,
          httpOnly: true,
          secure: origin.startsWith("https:"),
          sameSite: "Lax",
          maxAge: STATE_SECONDS,
        });
      else deleteCookie(c, popupCookie, { path: cookiePath, secure: origin.startsWith("https:") });
      return c.json(
        { url: (await provider.authorizationUrl(state, codeVerifier)).toString() },
        200,
      );
    },
  );

  // Not part of the JSON API: the provider redirects the browser here.
  app.get("/api/v1/auth/oauth/:provider/callback", async (c) => {
    const key = c.req.param("provider") as ProviderKey;
    const provider = providers.get(key);
    const query = new URL(c.req.url).searchParams;
    const browserState = getCookie(c, stateCookie);
    deleteCookie(c, stateCookie, { path: cookiePath, secure: origin.startsWith("https:") });
    const popup = popupValue(getCookie(c, popupCookie));
    if (popup)
      deleteCookie(c, popupCookie, { path: cookiePath, secure: origin.startsWith("https:") });
    // A popup's landing page passes the result to its opener and closes.
    const back = (to: Context, path: string, params: Record<string, string | undefined>) =>
      backTo(to, path, { ...params, popup });
    const queryState = query.get("state");
    if (
      !provider ||
      !browserState ||
      !queryState ||
      !equalHex(sessionDigest(browserState), sessionDigest(queryState))
    )
      return back(c, "/", { oauth_error: "state", provider: key });

    const now = new Date();
    const record = await db.oAuthState.findUnique({
      where: { stateHash: sessionDigest(queryState) },
    });
    const consumed = record
      ? await db.oAuthState.updateMany({
          where: {
            id: record.id,
            provider: providerEnum[key],
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: { consumedAt: now },
        })
      : { count: 0 };
    if (!record || consumed.count !== 1)
      return back(c, "/", { oauth_error: "state", provider: key });

    const linking = record.purpose === "LINK";
    const inviting = record.purpose === "INVITE";
    const reauthing = record.purpose === "REAUTH";
    // Re-verification comes back to the page it started on (a dashboard path).
    const failPath = linking ? "/security" : reauthing ? (record.returnTo ?? "/") : "/";
    const failParams = (error: string) => ({
      oauth_error: error,
      provider: key,
      returnTo: linking || reauthing ? undefined : (record.returnTo ?? undefined),
    });
    if (query.get("error")) return back(c, failPath, failParams("denied"));

    let profile: ProviderProfile;
    try {
      // Only the query string matters here; the path is the configured redirect URI.
      const callback = new URL(`/api/v1/auth/oauth/${key}/callback?${query}`, origin);
      profile = await provider.profileFromCallback(callback, queryState, record.codeVerifier);
    } catch {
      return back(c, failPath, failParams("provider"));
    }

    if (inviting) {
      const result = await acceptInviteWithIdentity(db, config, c, {
        inviteId: record.inviteId,
        userId: record.userId,
        provider: key,
        profile,
      });
      if (result.kind === "error")
        return back(c, "/", { oauth_error: result.error, provider: key });
      applySignIn(c, config.PUBLIC_ORIGIN, result.signIn);
      protection.rememberDevice(c);
      if (result.signIn.kind === "mfa") return back(c, "/", { mfa: "required" });
      // The dashboard then offers a Passkey on this device, if the account has none.
      return back(c, "/", { signed_in: key, setup: "passkey" });
    }

    if (reauthing) {
      const auth = await authenticateRequest(c);
      if (!auth || auth.user.id !== record.userId || auth.sessionId !== record.sessionId)
        return back(c, failPath, failParams("session"));
      // Only the provider account linked to this Keyway account proves it is the same person.
      const identity = await db.externalIdentity.findUnique({
        where: {
          provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
        },
        select: { id: true, userId: true },
      });
      if (!identity || identity.userId !== auth.user.id)
        return back(c, failPath, failParams("wrong_account"));
      try {
        await db.$transaction(async (tx) => {
          await tx.externalIdentity.update({
            where: { id: identity.id },
            data: { lastUsedAt: now, username: profile.username },
          });
          await renewVerification(tx, auth, { factor: key });
        });
      } catch (error) {
        if (error instanceof SessionEnded) return back(c, failPath, failParams("session"));
        throw error;
      }
      return back(c, failPath, { reauthed: key });
    }

    if (linking) {
      const auth = await authenticateRequest(c);
      if (
        !auth ||
        !isRecentlyVerified(auth) ||
        auth.user.id !== record.userId ||
        auth.sessionId !== record.sessionId
      )
        return back(c, failPath, failParams("session"));
      try {
        await db.$transaction(async (tx) => {
          const identity = await tx.externalIdentity.create({
            data: {
              userId: auth.user.id,
              provider: providerEnum[key],
              providerUserId: profile.id,
              username: profile.username,
            },
            select: { id: true },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "identity.link",
              targetType: "identity",
              targetId: `${key}:${profile.id}`,
              outcome: "success",
            },
          });
          await notify(tx, linkedAccountChanged, {
            recipients: [auth.user.id],
            subject: { type: "identity", id: identity.id },
            data: { provider: key, change: "linked" },
            dedupeKey: `security.linked_account_changed:linked:${identity.id}`,
            originSessions: [auth.sessionId],
          });
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const taken = await db.externalIdentity.findUnique({
            where: {
              provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
            },
            select: { userId: true },
          });
          return back(
            c,
            failPath,
            failParams(
              taken && taken.userId !== auth.user.id ? "identity_taken" : "already_linked",
            ),
          );
        }
        throw error;
      }
      return back(c, "/security", { linked: key });
    }

    const identity = await db.externalIdentity.findUnique({
      where: {
        provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
      },
      include: { user: true },
    });
    if (!identity || identity.user.kind !== "PERSON" || identity.user.status !== "ACTIVE")
      return back(c, "/", failParams("not_linked"));
    const signIn = await db.$transaction(async (tx) => {
      await tx.externalIdentity.update({
        where: { id: identity.id },
        // Keep the handle current; the stable ID stays the only match key.
        data: { lastUsedAt: now, username: profile.username },
      });
      await tx.auditEvent.create({
        data: {
          actorId: identity.userId,
          action: `auth.${key}`,
          targetType: "user",
          targetId: identity.userId,
          outcome: "success",
        },
      });
      return prepareSignIn(tx, {
        userId: identity.userId,
        method: providerEnum[key],
        meta: clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
        returnTo: record.returnTo,
      });
    });
    applySignIn(c, config.PUBLIC_ORIGIN, signIn);
    protection.rememberDevice(c);
    // With an authenticator, the dashboard asks for the second step before continuing.
    if (signIn.kind === "mfa")
      return back(c, "/", { mfa: "required", returnTo: record.returnTo ?? undefined });
    return back(c, "/", { signed_in: key, returnTo: record.returnTo ?? undefined });
  });
}
