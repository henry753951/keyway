import { createRoute, z } from "@hono/zod-openapi";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { errorSchema, okSchema, passkeySchema, renamePasskeySchema } from "../../http/contracts.ts";
import { finalizePasskeyRegistration } from "../auth/passkey-flow.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { optionsSchema, passkeyResponseSchema } from "../auth/passkey.ts";
import type { ProviderKey } from "../auth/oauth.ts";
import { removeSignInMethod } from "./remove-sign-in-method.ts";
import { passkeyProvider, storedAaguid } from "./passkey-providers.ts";

const passkeyFields = {
  id: true,
  nickname: true,
  aaguid: true,
  deviceType: true,
  backedUp: true,
  createdAt: true,
  lastUsedAt: true,
  credentialId: true,
  publicKey: true,
} as const;

/** The public view of a stored Passkey; the AAGUID itself stays on the server. */
function passkeyView(credential: {
  id: string;
  nickname: string | null;
  aaguid: string | null;
  deviceType: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  credentialId: string;
  publicKey: Uint8Array;
}) {
  return {
    id: credential.id,
    nickname: credential.nickname,
    provider: passkeyProvider(credential.aaguid),
    deviceType: credential.deviceType,
    backedUp: credential.backedUp,
    createdAt: credential.createdAt.toISOString(),
    lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
  };
}

/** The signed-in person's Passkeys: list, name, revoke and register. */
export function registerAccountPasskeyRoutes(
  { app, db, config, origin, mailer, authenticateRequest }: RouteContext,
  enabledProviders: ProviderKey[],
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/passkeys",
      responses: { 200: json(z.array(passkeySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        select: passkeyFields,
      });
      return c.json(credentials.map(passkeyView), 200);
    },
  );

  // Naming changes no sign-in method, so it needs the owner's session but not a recent one.
  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/me/passkeys/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(renamePasskeySchema) },
      responses: {
        200: json(passkeySchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const { nickname } = c.req.valid("json");
      const renamed = await db.$transaction(async (tx) => {
        // The owner check is part of the write: another account's ID matches nothing.
        const changed = await tx.passkeyCredential.updateMany({
          where: { id, userId: auth.user.id },
          data: { nickname },
        });
        if (changed.count !== 1) return null;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "passkey.rename",
            targetType: "passkey",
            targetId: id,
            outcome: "success",
          },
        });
        return tx.passkeyCredential.findUniqueOrThrow({ where: { id }, select: passkeyFields });
      });
      return renamed ? c.json(passkeyView(renamed), 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/{id}/revoke",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      const result = await removeSignInMethod(
        db,
        auth.user.id,
        { kind: "passkey", id },
        enabledProviders,
        mailer !== null,
        auth.sessionId,
      );
      if (result === "last_sign_in_method") return c.json({ error: result }, 403);
      return result === "removed"
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/options",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c, true);
      if (!auth || (auth.recoveryRequired && !auth.user.mfaRecoveryRequired))
        return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const credentials = await db.passkeyCredential.findMany({ where: { userId: auth.user.id } });
      const options = await generateRegistrationOptions({
        rpName: "Keyway",
        rpID,
        userName: auth.user.username,
        userDisplayName: auth.user.displayName,
        userID: Buffer.from(auth.user.id),
        attestationType: "none",
        timeout: 60_000,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        // ES256 first, then EdDSA; RS256 stays for older Windows Hello.
        supportedAlgorithmIDs: [-7, -8, -257],
        excludeCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports,
        })),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: "REGISTER",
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
      path: "/api/v1/me/passkeys/verify",
      request: { body: json(passkeyResponseSchema) },
      responses: {
        200: json(passkeySchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c, true);
      if (!auth || (auth.recoveryRequired && !auth.user.mfaRecoveryRequired))
        return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: "REGISTER",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!challenge) return c.json({ error: "invalid_challenge" }, 400);
      let verification;
      try {
        if (!input.credential.response.attestationObject)
          return c.json({ error: "invalid_credential" }, 400);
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
      const saved = await finalizePasskeyRegistration(db, {
        challengeId: challenge.id,
        sessionId: auth.sessionId,
        userId: auth.user.id,
        credential: {
          id: info.credential.id,
          publicKey: new Uint8Array(info.credential.publicKey),
          counter: info.credential.counter,
          transports: input.credential.response.transports ?? [],
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
          aaguid: storedAaguid(info.aaguid),
        },
      });
      if (!saved) return c.json({ error: "invalid_challenge" }, 400);
      // The new Passkey, so the page can offer to name it straight away.
      return c.json(passkeyView(saved), 200);
    },
  );
}
