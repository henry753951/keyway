import { createRoute, z } from "@hono/zod-openapi";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import * as oauth from "oauth4webapi";
import { errorSchema, invitedEmailSchema, okSchema, userSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { overLimit, rateLimit, sourceKey } from "../../lib/rate-limit.ts";
import { hasAdminRole, sessionDigest } from "../../lib/security.ts";
import { storedAaguid } from "../account/passkey-providers.ts";
import { optionsSchema, passkeyResponseSchema } from "../auth/passkey.ts";
import { OAUTH_COOKIE_PATH, oauthStateCookie, STATE_SECONDS } from "../auth/oauth-routes.ts";
import { providerEnum, providerKeys, type OAuthProvider, type ProviderKey } from "../auth/oauth.ts";
import { applySignIn, prepareSignIn } from "../auth/sign-in.ts";
import { passkeyAdded } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import {
  consumeInvite,
  findInvite,
  invitePath,
  issueInvite,
  openInvite,
  revokeInvites,
} from "./invites.ts";
import { mailInvite } from "./invite-mail.ts";

const tokenParam = z.object({ token: z.string().min(1).max(100) });
const inviteLinkSchema = z
  .object({
    url: z.url(),
    expiresAt: z.iso.datetime(),
    purpose: z.enum(["ACTIVATE", "RECOVERY"]),
    emailed: invitedEmailSchema,
  })
  .openapi("InviteLink");
const issueInviteSchema = z
  .object({
    /** Also mail the link to the account's own address (needs mail configured). */
    sendEmail: z.boolean().default(false),
  })
  .openapi("IssueInvite");
const openInviteSchema = z
  .object({
    open: z
      .object({
        purpose: z.enum(["ACTIVATE", "RECOVERY"]),
        expiresAt: z.iso.datetime(),
        createdAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .openapi("OpenInvite");
const invitationSchema = z
  .object({
    username: z.string(),
    displayName: z.string(),
    purpose: z.enum(["ACTIVATE", "RECOVERY"]),
    expiresAt: z.iso.datetime(),
    providers: z.array(z.enum(providerKeys)),
  })
  .openapi("Invitation");

const purposeOf = (value: string): "ACTIVATE" | "RECOVERY" =>
  value === "RECOVERY" ? "RECOVERY" : "ACTIVATE";
const challengePurpose = (inviteId: string) => `INVITE:${inviteId}`;

/**
 * Invite links. Administrators issue, show and revoke them; the person who holds a link
 * (signed out) sees whose account it is, then sets up a Passkey or links GitHub / Discord,
 * which uses up the link, activates the account and signs them in.
 */
export function registerInviteRoutes(
  { app, db, config, origin, mailer, authenticateRequest }: RouteContext,
  providers: Map<ProviderKey, OAuthProvider>,
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  // Per visitor address: bounds guessing and challenge spam.
  const perSource = rateLimit("invite", 60, 10 * 60_000);
  const limited = (c: Context) =>
    overLimit(
      db,
      perSource,
      sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress),
    );
  const enabled = () => [...providers.keys()];

  const admin = async (c: Context) => {
    const auth = await authenticateRequest(c);
    if (!auth) return { error: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { error: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  };
  const userParam = z.object({ id: z.uuid() });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/invite-link",
      description: "Whether the account has an open invite link. The link itself is shown once.",
      request: { params: userParam },
      responses: {
        200: json(openInviteSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const checked = await admin(c);
      if ("error" in checked) return checked.error;
      const open = await openInvite(db, c.req.valid("param").id);
      return c.json(
        {
          open: open
            ? {
                purpose: purposeOf(open.purpose),
                expiresAt: open.expiresAt.toISOString(),
                createdAt: open.createdAt.toISOString(),
              }
            : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/invite-link",
      description:
        "Issues a new single-use link and revokes the previous one. For an active account it is a recovery link that adds a sign-in method, so it needs a recent sign-in. With `sendEmail` the link is also mailed to the account's own address.",
      request: { params: userParam, body: { ...json(issueInviteSchema), required: false } },
      responses: {
        200: json(inviteLinkSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const checked = await admin(c);
      if ("error" in checked) return checked.error;
      const { auth } = checked;
      const user = await db.user.findUnique({
        where: { id: c.req.valid("param").id, kind: "PERSON" },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      if (user.status === "DISABLED") return c.json({ error: "account_disabled" }, 400);
      const purpose: "ACTIVATE" | "RECOVERY" = user.status === "ACTIVE" ? "RECOVERY" : "ACTIVATE";
      if (purpose === "RECOVERY" && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      const { sendEmail } = c.req.valid("json") ?? { sendEmail: false };
      if (sendEmail && !mailer) return c.json({ error: "email_not_configured" }, 400);
      const issued = await db.$transaction((tx) =>
        issueInvite(tx, { userId: user.id, actorId: auth.user.id, purpose }),
      );
      const url = new URL(invitePath(issued.token), config.PUBLIC_ORIGIN).href;
      const emailed =
        sendEmail && mailer
          ? await mailInvite(db, mailer, {
              userId: user.id,
              actorId: auth.user.id,
              to: user.email,
              displayName: user.displayName,
              url,
              token: issued.token,
              purpose,
            })
          : null;
      return c.json({ url, expiresAt: issued.expiresAt.toISOString(), purpose, emailed }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/users/{id}/invite-link",
      request: { params: userParam },
      responses: { 200: json(okSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const checked = await admin(c);
      if ("error" in checked) return checked.error;
      await db.$transaction((tx) =>
        revokeInvites(tx, { userId: c.req.valid("param").id, actorId: checked.auth.user.id }),
      );
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/invite/{token}",
      description: "Public. Whose account an open link is for; 404 when used, revoked or expired.",
      request: { params: tokenParam },
      responses: { 200: json(invitationSchema), 404: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      if (await limited(c)) return c.json({ error: "rate_limited" }, 429);
      const invite = await findInvite(db, c.req.valid("param").token);
      if (!invite) return c.json({ error: "invalid_invite" }, 404);
      return c.json(
        {
          username: invite.user.username,
          displayName: invite.user.displayName,
          purpose: purposeOf(invite.purpose),
          expiresAt: invite.expiresAt.toISOString(),
          providers: enabled(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/invite/{token}/passkey/options",
      request: { params: tokenParam },
      responses: { 200: json(optionsSchema), 404: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      if (await limited(c)) return c.json({ error: "rate_limited" }, 429);
      const invite = await findInvite(db, c.req.valid("param").token);
      if (!invite) return c.json({ error: "invalid_invite" }, 404);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: invite.userId },
      });
      const options = await generateRegistrationOptions({
        rpName: "Keyway",
        rpID,
        userName: invite.user.username,
        userDisplayName: invite.user.displayName,
        userID: Buffer.from(invite.userId),
        attestationType: "none",
        timeout: 60_000,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        supportedAlgorithmIDs: [-7, -8, -257],
        excludeCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports,
        })),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: invite.userId,
          purpose: challengePurpose(invite.id),
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + 120_000),
        },
      });
      return c.json({ challengeId: challenge.id, options }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/invite/{token}/passkey/verify",
      description: "Stores the Passkey, uses up the link, activates the account and signs in.",
      request: { params: tokenParam, body: json(passkeyResponseSchema) },
      responses: {
        200: json(userSchema),
        400: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      if (await limited(c)) return c.json({ error: "rate_limited" }, 429);
      const invite = await findInvite(db, c.req.valid("param").token);
      if (!invite) return c.json({ error: "invalid_invite" }, 404);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: invite.userId,
          purpose: challengePurpose(invite.id),
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!challenge || !input.credential.response.attestationObject)
        return c.json({ error: "invalid_challenge" }, 400);
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: input.credential as unknown as RegistrationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const info = verification.registrationInfo;
      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      const gone = new Error("invite_gone");
      let result;
      try {
        result = await db.$transaction(async (tx) => {
          const now = new Date();
          const used = await tx.passkeyChallenge.updateMany({
            where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
            data: { consumedAt: now },
          });
          if (used.count !== 1) throw gone;
          if (
            !(await consumeInvite(tx, {
              inviteId: invite.id,
              userId: invite.userId,
              method: "passkey",
            }))
          )
            throw gone;
          const saved = await tx.passkeyCredential.create({
            data: {
              userId: invite.userId,
              credentialId: info.credential.id,
              publicKey: Buffer.from(info.credential.publicKey),
              counter: info.credential.counter,
              transports: input.credential.response.transports ?? [],
              deviceType: info.credentialDeviceType,
              backedUp: info.credentialBackedUp,
              aaguid: storedAaguid(info.aaguid),
              lastUsedAt: now,
            },
            select: { id: true },
          });
          await tx.auditEvent.create({
            data: {
              actorId: invite.userId,
              action: "passkey.register",
              targetType: "passkey",
              targetId: saved.id,
              outcome: "success",
            },
          });
          await notify(tx, passkeyAdded, {
            recipients: [invite.userId],
            subject: { type: "passkey", id: saved.id },
            data: { provider: null },
            dedupeKey: `security.passkey_added:${saved.id}`,
          });
          const signIn = await prepareSignIn(tx, {
            userId: invite.userId,
            method: "PASSKEY",
            meta,
          });
          const user = await tx.user.findUniqueOrThrow({
            where: { id: invite.userId },
            include: { roles: { include: { role: true } } },
          });
          return { signIn, user };
        });
      } catch (error) {
        if (error === gone) return c.json({ error: "invalid_invite" }, 404);
        throw error;
      }
      applySignIn(c, config.PUBLIC_ORIGIN, result.signIn);
      return c.json(
        {
          id: result.user.id,
          username: result.user.username,
          email: result.user.email,
          displayName: result.user.displayName,
          status: result.user.status,
          roles: result.user.mfaRecoveryRequired
            ? []
            : result.user.roles.map((row) => row.role.key),
          recoveryRequired: result.user.mfaRecoveryRequired,
        },
        200,
      );
    },
  );

  // Not part of the JSON API: the invite page navigates here, and the provider comes back to
  // the shared OAuth callback, which finishes the invite (oauth-routes.ts).
  app.get("/api/v1/invite/:token/oauth/:provider/start", async (c) => {
    const back = (error: string) =>
      c.redirect(new URL(`${invitePath(c.req.param("token"))}?error=${error}`, origin).href, 302);
    if (await limited(c)) return back("rate_limited");
    const key = c.req.param("provider") as ProviderKey;
    const provider = (providerKeys as readonly string[]).includes(key) ? providers.get(key) : null;
    if (!provider) return back("provider");
    const invite = await findInvite(db, c.req.param("token"));
    if (!invite) return back("invalid");
    const state = oauth.generateRandomState();
    const codeVerifier = oauth.generateRandomCodeVerifier();
    await db.oAuthState.create({
      data: {
        stateHash: sessionDigest(state),
        provider: providerEnum[key],
        purpose: "INVITE",
        userId: invite.userId,
        inviteId: invite.id,
        codeVerifier,
        expiresAt: new Date(Date.now() + STATE_SECONDS * 1000),
      },
    });
    setCookie(c, oauthStateCookie(origin), state, {
      path: OAUTH_COOKIE_PATH,
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "Lax",
      maxAge: STATE_SECONDS,
    });
    return c.redirect((await provider.authorizationUrl(state, codeVerifier)).toString(), 302);
  });
}
