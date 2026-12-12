import { LIMITS } from "../../lib/api-policy.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import { createRoute } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { setCookie } from "hono/cookie";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import { errorSchema, userSchema } from "../../http/contracts.ts";
import {
  RECOVERY_SESSION_SECONDS,
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
} from "../../lib/security.ts";
import { clientInfo } from "../../lib/device.ts";
import { finalizePasskeyLogin } from "./passkey-flow.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { optionsSchema, passkeyAssertionSchema } from "./passkey.ts";

/** Passkey sign-in (WebAuthn assertion). */
export function registerPasskeyLoginRoutes({
  app,
  db,
  config,
  origin,
  protection,
}: RouteContext): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/passkey/options",
      responses: { 200: json(optionsSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const address = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress;
      if (await overLimit(db, LIMITS.passkeyOptions, sourceKey(address)))
        return c.json({ error: "rate_limited" }, 429);
      // The page asks for two challenges at once (the autofill request and the one kept ready
      // for the button), so a serialization conflict is retried rather than refused.
      for (let attempt = 1; ; attempt++) {
        try {
          const issued = await db.$transaction(
            async (tx) => {
              const count = await tx.passkeyChallenge.count({
                where: {
                  purpose: "AUTHENTICATE",
                  createdAt: { gt: new Date(Date.now() - 60_000) },
                },
              });
              if (count >= 1000) return null;
              const options = await generateAuthenticationOptions({
                rpID,
                userVerification: "required",
                timeout: 60_000,
              });
              const challenge = await tx.passkeyChallenge.create({
                data: {
                  purpose: "AUTHENTICATE",
                  challenge: options.challenge,
                  expiresAt: new Date(Date.now() + 120_000),
                },
              });
              return { challengeId: challenge.id, options };
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
          return issued ? c.json(issued, 200) : c.json({ error: "rate_limited" }, 429);
        } catch (error) {
          if (!isTransactionWriteConflict(error)) throw error;
          if (attempt >= 3) return c.json({ error: "rate_limited" }, 429);
        }
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/passkey/verify",
      description: "Signs in with a Passkey.",
      request: { body: json(passkeyAssertionSchema) },
      responses: { 200: json(userSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          purpose: "AUTHENTICATE",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      const credential = await db.passkeyCredential.findUnique({
        where: { credentialId: input.credential.id },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      if (!challenge || !credential || credential.user.status !== "ACTIVE")
        return c.json({ error: "invalid_credential" }, 401);
      const now = new Date();
      const sessionEnds = new Date(
        now.getTime() +
          (credential.user.mfaRecoveryRequired ? RECOVERY_SESSION_SECONDS : SESSION_SECONDS) * 1000,
      );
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
        return c.json({ error: "invalid_credential" }, 401);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 401);
      const token = sessionToken();
      const saved = await finalizePasskeyLogin(db, {
        challengeId: challenge.id,
        credentialId: credential.id,
        userId: credential.userId,
        oldCounter: credential.counter,
        newCounter: verification.authenticationInfo.newCounter,
        tokenHash: sessionDigest(token),
        expiresAt: sessionEnds,
        ...clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
      });
      if (!saved) return c.json({ error: "invalid_credential" }, 401);
      setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), token, {
        path: "/",
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: SESSION_SECONDS,
      });
      protection.rememberDevice(c);
      const user = credential.user;
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          roles: user.mfaRecoveryRequired ? [] : user.roles.map((row) => row.role.key),
          recoveryRequired: user.mfaRecoveryRequired,
        },
        200,
      );
    },
  );
}
