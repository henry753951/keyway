import { passkeyAllowList } from "../auth/passkey.ts";
import { createRoute, z } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type Authenticated, type RouteContext } from "../../http/context.ts";
import { passkeyResponseSchema } from "../auth/passkey.ts";
import { nasVaultOptionsSchema, nasVaultSealedSchema } from "./contracts.ts";

const VAULT_PURPOSE = "NAS_VAULT";
const REVEAL_PURPOSE = "NAS_REVEAL";
const VAULT_CHALLENGES_PER_MINUTE = 10;
/** Reveals each person may start per hour; every successful one is audited. */
export const REVEALS_PER_HOUR = 10;

const b64 = (value: Uint8Array) => Buffer.from(value).toString("base64url");
const raw = (value: string) => Buffer.from(value, "base64url");

/** Removes the stored copy; call whenever the NAS password changes or access ends. */
export async function clearNasVault(tx: Prisma.TransactionClient, userId: string) {
  await tx.nasPasswordVault.deleteMany({ where: { userId } });
}
/** A vault whose last wrapping Passkey is gone can never be opened again. */
export async function dropUnopenableNasVault(tx: Prisma.TransactionClient, userId: string) {
  await tx.nasPasswordVault.deleteMany({ where: { userId, wraps: { none: {} } } });
}

export class Stale extends Error {}

export const NAS_VAULT_PURPOSE = "NAS_VAULT";

/**
 * Verifies an assertion by one of the account's own Passkeys for an unconsumed challenge of a
 * purpose. Returns a step that consumes the challenge inside the caller's transaction, null when
 * the assertion is not acceptable, or "prf_output_sent" when the browser leaked the PRF output.
 * The NAS password change uses it too: its PRF assertion is also the re-check (signing UX, 2026-12-03).
 */
export function vaultAssertionVerifier(db: RouteContext["db"], rpID: string, origin: string) {
  return async function verifyOwner(
    auth: Authenticated,
    purpose: string,
    input: z.infer<typeof passkeyResponseSchema>,
  ) {
    // The browser must strip the PRF output before sending; refuse a client that does not.
    const prf = input.credential.clientExtensionResults.prf;
    if (prf && typeof prf === "object" && "results" in prf) return "prf_output_sent" as const;
    const challenge = await db.passkeyChallenge.findFirst({
      where: {
        id: input.challengeId,
        userId: auth.user.id,
        purpose,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    const credential = await db.passkeyCredential.findFirst({
      where: { credentialId: input.credential.id, userId: auth.user.id },
    });
    if (!challenge || !credential) return null;
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: input.credential as unknown as AuthenticationResponseJSON,
        expectedChallenge: challenge.challenge,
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
      return null;
    }
    if (!verification.verified) return null;
    const newCounter = verification.authenticationInfo.newCounter;
    return {
      passkeyId: credential.id,
      async consume(tx: Prisma.TransactionClient) {
        const now = new Date();
        const consumed = await tx.passkeyChallenge.updateMany({
          where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        const used = await tx.passkeyCredential.updateMany({
          where: { id: credential.id, userId: auth.user.id, counter: credential.counter },
          data: { counter: newCounter, lastUsedAt: now },
        });
        if (consumed.count !== 1 || used.count !== 1) throw new Stale();
      },
    };
  };
}

/**
 * Stores and returns the SMB password only as browser-made ciphertext. Writing and reading
 * both need a fresh, server-verified Passkey assertion of the account owner; the key that
 * opens the copy comes from that Passkey's PRF output, which never reaches the server.
 */
export function registerNasVaultRoutes({
  app,
  db,
  config,
  origin,
  authenticateRequest,
}: RouteContext) {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
    429: json(errorSchema),
  };
  const activeAccount = (auth: Authenticated) =>
    auth.user.status === "ACTIVE" && auth.user.nasTier
      ? db.nasAccount.findFirst({
          where: {
            userId: auth.user.id,
            linkedFingerprint: null,
            status: "ACTIVE",
            tier: auth.user.nasTier,
          },
        })
      : null;

  async function issue(
    auth: Authenticated,
    purpose: string,
    credentials: { credentialId: string; transports: string[] }[],
  ) {
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      timeout: 60_000,
      allowCredentials: passkeyAllowList(credentials),
    });
    const challenge = await db.passkeyChallenge.create({
      data: {
        userId: auth.user.id,
        purpose,
        challenge: options.challenge,
        expiresAt: new Date(Date.now() + 120_000),
      },
    });
    return { challengeId: challenge.id, options };
  }

  const verifyOwner = vaultAssertionVerifier(db, rpID, origin);

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password/vault/options",
      responses: { 200: json(nasVaultOptionsSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!(await activeAccount(auth))) return c.json({ error: "not_found" }, 404);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        select: { credentialId: true, transports: true },
      });
      if (credentials.length === 0) return c.json({ error: "no_passkey" }, 404);
      const recent = await db.passkeyChallenge.count({
        where: {
          userId: auth.user.id,
          purpose: VAULT_PURPOSE,
          createdAt: { gt: new Date(Date.now() - 60_000) },
        },
      });
      if (recent >= VAULT_CHALLENGES_PER_MINUTE) return c.json({ error: "rate_limited" }, 429);
      return c.json({ ...(await issue(auth, VAULT_PURPOSE, credentials)), salts: [] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/nas/password/vault",
      request: {
        body: json(
          passkeyResponseSchema.extend({
            /** The account version the password was just set at; anything newer refuses. */
            version: z.number().int().min(1),
            sealed: nasVaultSealedSchema,
          }),
        ),
      },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const verified = await verifyOwner(auth, VAULT_PURPOSE, input);
      if (verified === "prf_output_sent") return c.json({ error: "prf_output_sent" }, 400);
      if (!verified) return c.json({ error: "invalid_credential" }, 400);
      const userId = auth.user.id;
      const { sealed } = input;
      try {
        const outcome = await db.$transaction(async (tx) => {
          // The same lock as password changes, so a vault never outlives a newer password.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0))::text`;
          const account = await tx.nasAccount.findUnique({ where: { userId } });
          if (
            !account ||
            account.linkedFingerprint ||
            account.status !== "ACTIVE" ||
            account.tier !== auth.user.nasTier
          )
            return "not_found" as const;
          await verified.consume(tx);
          if (account.version !== input.version || !account.passwordSetAt)
            return "nas_version_conflict" as const;
          await clearNasVault(tx, userId);
          await tx.nasPasswordVault.create({
            data: {
              userId,
              ciphertext: raw(sealed.ciphertext),
              iv: raw(sealed.iv),
              wraps: {
                create: {
                  passkeyId: verified.passkeyId,
                  prfSalt: raw(sealed.prfSalt),
                  wrappedKey: raw(sealed.wrappedKey),
                  iv: raw(sealed.wrapIv),
                },
              },
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: "nas.password.vault",
              targetType: "passkey",
              targetId: verified.passkeyId,
              outcome: "success",
            },
          });
          return "ok" as const;
        });
        if (outcome === "not_found") return c.json({ error: "not_found" }, 404);
        if (outcome === "nas_version_conflict")
          return c.json({ error: "nas_version_conflict" }, 409);
        return c.json({ ok: true as const }, 200);
      } catch (error) {
        if (error instanceof Stale) return c.json({ error: "invalid_credential" }, 400);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password/reveal/options",
      responses: { 200: json(nasVaultOptionsSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!(await activeAccount(auth))) return c.json({ error: "not_found" }, 404);
      const wraps = await db.nasPasswordWrap.findMany({
        where: { userId: auth.user.id, passkey: { userId: auth.user.id } },
        select: { prfSalt: true, passkey: { select: { credentialId: true, transports: true } } },
      });
      if (wraps.length === 0) return c.json({ error: "nas_password_not_stored" }, 404);
      const limited = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-reveal:${auth.user.id}`}, 0))::text`;
        return (
          (await tx.passkeyChallenge.count({
            where: {
              userId: auth.user.id,
              purpose: REVEAL_PURPOSE,
              createdAt: { gt: new Date(Date.now() - 3_600_000) },
            },
          })) >= REVEALS_PER_HOUR
        );
      });
      if (limited) return c.json({ error: "rate_limited" }, 429);
      const issued = await issue(
        auth,
        REVEAL_PURPOSE,
        wraps.map((wrap) => wrap.passkey),
      );
      return c.json(
        {
          ...issued,
          salts: wraps.map((wrap) => ({
            credentialId: wrap.passkey.credentialId,
            prfSalt: b64(wrap.prfSalt),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password/reveal",
      request: { body: json(passkeyResponseSchema) },
      responses: { 200: json(nasVaultSealedSchema), ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const verified = await verifyOwner(auth, REVEAL_PURPOSE, c.req.valid("json"));
      if (verified === "prf_output_sent") return c.json({ error: "prf_output_sent" }, 400);
      if (!verified) return c.json({ error: "invalid_credential" }, 400);
      const userId = auth.user.id;
      try {
        const found = await db.$transaction(async (tx) => {
          const account = await tx.nasAccount.findUnique({ where: { userId } });
          if (
            !account ||
            account.linkedFingerprint ||
            account.status !== "ACTIVE" ||
            account.tier !== auth.user.nasTier
          )
            return null;
          await verified.consume(tx);
          const vault = await tx.nasPasswordVault.findUnique({ where: { userId } });
          const wrap = await tx.nasPasswordWrap.findUnique({
            where: { userId_passkeyId: { userId, passkeyId: verified.passkeyId } },
          });
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: "nas.password.reveal",
              targetType: "passkey",
              targetId: verified.passkeyId,
              outcome: vault && wrap ? "success" : "not_found",
            },
          });
          return vault && wrap ? { vault, wrap } : null;
        });
        if (!found) return c.json({ error: "nas_password_not_stored" }, 404);
        return c.json(
          {
            ciphertext: b64(found.vault.ciphertext),
            iv: b64(found.vault.iv),
            prfSalt: b64(found.wrap.prfSalt),
            wrappedKey: b64(found.wrap.wrappedKey),
            wrapIv: b64(found.wrap.iv),
          },
          200,
        );
      } catch (error) {
        if (error instanceof Stale) return c.json({ error: "invalid_credential" }, 400);
        throw error;
      }
    },
  );
}
