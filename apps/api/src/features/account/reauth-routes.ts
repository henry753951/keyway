import { passkeyAllowList } from "../auth/passkey.ts";
import { createRoute } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { Context } from "hono";
import {
  errorSchema,
  okSchema,
  reauthEmailSchema,
  reauthMfaSchema,
  reauthResultSchema,
  reauthStatusSchema,
} from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { mfaKey } from "../../lib/mfa.ts";
import { RECENT_SIGN_IN_MS } from "../../lib/security.ts";
import { optionsSchema, passkeyAssertionSchema } from "../auth/passkey.ts";
import { consumeSecondFactor } from "../auth/second-factor.ts";
import { checkEmailCode, consumeEmailCode, issueEmailCode } from "../auth/email-code.ts";
import type { ProviderKey } from "../auth/oauth.ts";
import { renewVerification as renew, SessionEnded } from "./renew-verification.ts";
import { hitsSoFar, overLimit, rateLimit } from "../../lib/rate-limit.ts";

const REAUTH_PURPOSE = "REAUTHENTICATE";
const CHALLENGES_PER_MINUTE = 10;
/** Failed authenticator / recovery codes allowed per account in the window below. */
const MFA_FAILURES_ALLOWED = 5;
const MFA_FAILURE_WINDOW_MS = 15 * 60_000;
const mfaFailures = rateLimit("reauth-mfa-failure", MFA_FAILURES_ALLOWED, MFA_FAILURE_WINDOW_MS);

/**
 * Re-verification for actions that need a recent sign-in (adding or removing sign-in
 * methods). The signed-in person proves it is still them with any one method of this
 * account — a Passkey, a code sent to its own address (when mail is configured), a round
 * trip through its linked GitHub / Discord account (in oauth-routes), the authenticator's
 * code or a recovery code (one method is enough) — and only then is the
 * current session's verification time renewed. It never
 * creates a session, switches account or extends the 30-day session lifetime.
 */
export function registerReauthRoutes(
  { app, db, config, origin, mailer, authenticateRequest }: RouteContext,
  enabledProviders: readonly ProviderKey[],
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const key = mfaKey(config.MFA_ENCRYPTION_KEY);
  const signedIn = (c: Context) => authenticateRequest(c);

  const result = (auth: Authenticated, verifiedAt: Date) => ({
    userId: auth.user.id,
    recentUntil: new Date(verifiedAt.getTime() + RECENT_SIGN_IN_MS).toISOString(),
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/reauth",
      responses: { 200: json(reauthStatusSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const [passkeys, totp, identities] = await Promise.all([
        db.passkeyCredential.count({ where: { userId: auth.user.id } }),
        db.totpCredential.findUnique({ where: { userId: auth.user.id } }),
        db.externalIdentity.findMany({
          where: { userId: auth.user.id },
          select: { provider: true },
        }),
      ]);
      const linked = new Set(identities.map((row) => row.provider.toLowerCase()));
      return c.json(
        {
          recentUntil: isRecentlyVerified(auth)
            ? new Date(auth.verifiedAt.getTime() + RECENT_SIGN_IN_MS).toISOString()
            : null,
          passkey: passkeys > 0,
          email: auth.user.email,
          emailCode: mailer !== null,
          mfa: Boolean(totp?.confirmedAt),
          providers: enabledProviders.filter((key) => linked.has(key)),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/email/start",
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
        502: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!mailer) return c.json({ error: "email_not_configured" }, 404);
      // The code goes only to this account's own address, never to one the request names.
      const sent = await issueEmailCode(db, config, mailer, auth.user.id, "REAUTH");
      if (sent === "ineligible") return c.json({ error: "unauthorized" }, 401);
      if (sent === "limited") return c.json({ error: "rate_limited" }, 429);
      if (sent === "failed") return c.json({ error: "delivery_failed" }, 502);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/email/verify",
      request: { body: json(reauthEmailSchema) },
      responses: {
        200: json(reauthResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!mailer) return c.json({ error: "email_not_configured" }, 404);
      const input = c.req.valid("json");
      const challengeId = await checkEmailCode(db, config, auth.user, "REAUTH", input.code);
      if (!challengeId) return c.json({ error: "invalid_code" }, 400);
      const codeGone = new Error("invalid_code");
      try {
        const verifiedAt = await db.$transaction(async (tx) => {
          const consumed = await consumeEmailCode(tx, {
            challengeId,
            userId: auth.user.id,
            purpose: "REAUTH",
          });
          if (!consumed) throw codeGone;
          // The code reached the current address (checkEmailCode compares it), so it is verified.
          await tx.user.update({
            where: { id: auth.user.id },
            data: { emailVerifiedAt: new Date() },
          });
          return renew(tx, auth, { factor: "email" });
        });
        return c.json(result(auth, verifiedAt), 200);
      } catch (error) {
        if (error === codeGone) return c.json({ error: "invalid_code" }, 400);
        if (error instanceof SessionEnded) return c.json({ error: "unauthorized" }, 401);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/passkey/options",
      responses: {
        200: json(optionsSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        select: { credentialId: true, transports: true },
      });
      if (credentials.length === 0) return c.json({ error: "not_found" }, 404);
      const recent = await db.passkeyChallenge.count({
        where: {
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
          createdAt: { gt: new Date(Date.now() - 60_000) },
        },
      });
      if (recent >= CHALLENGES_PER_MINUTE) return c.json({ error: "rate_limited" }, 429);
      // Only this account's own Passkeys are offered, so the browser cannot pick another one.
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        timeout: 60_000,
        allowCredentials: passkeyAllowList(credentials),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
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
      path: "/api/v1/me/reauth/passkey/verify",
      description: "確認是你本人 with a Passkey.",
      request: { body: json(passkeyAssertionSchema) },
      responses: {
        200: json(reauthResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      // A Passkey of another account never re-verifies this one, even if it is valid.
      const credential = await db.passkeyCredential.findFirst({
        where: { credentialId: input.credential.id, userId: auth.user.id },
      });
      if (!challenge || !credential) return c.json({ error: "invalid_credential" }, 400);
      const expectedChallenge = challenge.challenge;
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: input.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: credential.credentialId,
            publicKey: new Uint8Array(credential.publicKey),
            counter: credential.counter,
            transports: credential.transports,
          },
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const stale = new Error("stale_passkey_credential");
      try {
        const verifiedAt = await db.$transaction(async (tx) => {
          const now = new Date();
          const consumed = await tx.passkeyChallenge.updateMany({
            where: {
              id: challenge.id,
              userId: auth.user.id,
              purpose: REAUTH_PURPOSE,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1) throw stale;
          const used = await tx.passkeyCredential.updateMany({
            where: { id: credential.id, userId: auth.user.id, counter: credential.counter },
            data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: now },
          });
          if (used.count !== 1) throw stale;
          return renew(tx, auth, { factor: "passkey" });
        });
        return c.json(result(auth, verifiedAt), 200);
      } catch (error) {
        if (error === stale) return c.json({ error: "invalid_credential" }, 400);
        if (error instanceof SessionEnded) return c.json({ error: "unauthorized" }, 401);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/mfa/verify",
      request: { body: json(reauthMfaSchema) },
      responses: {
        200: json(reauthResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const totp = await db.totpCredential.findUnique({ where: { userId: auth.user.id } });
      if (!totp?.confirmedAt) return c.json({ error: "mfa_not_enrolled" }, 400);
      try {
        const outcome = await db.$transaction(async (tx) => {
          // Six digits on their own: failures are counted per account, like sign-in's five
          // tries. The user row lock serializes this account's attempts (same order as
          // sign-in MFA and MFA reset: user, then factor/session), so parallel requests
          // cannot all read "under the limit" before any failure is recorded.
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${auth.user.id}::uuid FOR UPDATE`;
          if ((await hitsSoFar(tx, mfaFailures, auth.user.id)) >= MFA_FAILURES_ALLOWED)
            return { kind: "limited" as const };
          const now = new Date();
          const factor = await consumeSecondFactor(tx, {
            userId: auth.user.id,
            key,
            otpSecret: config.OTP_SECRET,
            code: input.totpCode,
            recoveryCode: input.recoveryCode,
            now,
          });
          if (!factor) {
            // Counted and audited with this transaction (a wrong code writes nothing else).
            await overLimit(tx, mfaFailures, auth.user.id);
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "auth.reauth",
                targetType: "session",
                targetId: auth.sessionId,
                outcome: "failure",
                detail: { factor: input.totpCode !== undefined ? "totp" : "recovery_code" },
              },
            });
            return { kind: "wrong" as const };
          }
          return { kind: "verified" as const, at: await renew(tx, auth, { factor }) };
        });
        if (outcome.kind === "limited") return c.json({ error: "too_many_attempts" }, 429);
        if (outcome.kind === "wrong") return c.json({ error: "invalid_mfa_code" }, 400);
        return c.json(result(auth, outcome.at), 200);
      } catch (error) {
        if (error instanceof SessionEnded) return c.json({ error: "unauthorized" }, 401);
        throw error;
      }
    },
  );
}
