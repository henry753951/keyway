import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import type { AuthMethod, Prisma } from "../../generated/prisma/client.ts";
import {
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
  RECOVERY_SESSION_SECONDS,
} from "../../lib/security.ts";
import { noticeNewDevice } from "./new-device.ts";

export const MFA_SECONDS = 300;
export const mfaCookiePath = "/api/v1/auth/mfa";
export const mfaCookieName = (origin: string) =>
  origin.startsWith("https:") ? "__Secure-keyway_mfa" : "keyway_mfa";

export type ClientMeta = { userAgent: string | null; ipAddress: string | null };
export type SignIn = { kind: "session"; token: string } | { kind: "mfa"; token: string };
type Client = Prisma.TransactionClient;

/** Recovery sessions stay restricted after re-enrollment; sign in again for full access. */
export async function createSession(
  tx: Client,
  input: {
    userId: string;
    method: AuthMethod;
    meta: ClientMeta;
    totpVerified?: boolean;
    approvedFrom?: string;
  },
): Promise<string> {
  const token = sessionToken();
  // Login and reset serialize on the same user; a stale read cannot create full access after reset.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId, kind: "PERSON" } });
  const session = await tx.session.create({
    data: {
      userId: input.userId,
      tokenHash: sessionDigest(token),
      authMethod: input.method,
      strongVerified: input.totpVerified === true || input.method === "PASSKEY",
      recoveryOnly: user.mfaRecoveryRequired,
      userAgent: input.meta.userAgent,
      ipAddress: input.meta.ipAddress,
      expiresAt: new Date(
        Date.now() + (user.mfaRecoveryRequired ? RECOVERY_SESSION_SECONDS : SESSION_SECONDS) * 1000,
      ),
    },
    select: { id: true },
  });
  await noticeNewDevice(tx, {
    userId: input.userId,
    sessionId: session.id,
    method: input.method,
    ...input.meta,
    approvedFrom: input.approvedFrom,
  });
  return token;
}

/**
 * After a first factor: a session, or — when the account has an authenticator and the
 * factor was not a Passkey — a five-minute challenge for the authenticator or a recovery code.
 * Every first-factor route goes through here, so none can skip the second step.
 */
export async function prepareSignIn(
  tx: Client,
  input: { userId: string; method: AuthMethod; meta: ClientMeta; returnTo?: string | null },
): Promise<SignIn> {
  // Decide whether MFA is required under the same lock as reset/re-enrollment.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  if (input.method !== "PASSKEY") {
    const totp = await tx.totpCredential.findUnique({ where: { userId: input.userId } });
    if (totp?.confirmedAt) {
      const token = sessionToken();
      await tx.mfaChallenge.create({
        data: {
          tokenHash: sessionDigest(token),
          userId: input.userId,
          method: input.method,
          returnTo: input.returnTo ?? null,
          expiresAt: new Date(Date.now() + MFA_SECONDS * 1000),
        },
      });
      return { kind: "mfa", token };
    }
  }
  return { kind: "session", token: await createSession(tx, input) };
}

/** Sets the session cookie, or the short-lived cookie that carries the pending second step. */
export function applySignIn(c: Context, publicOrigin: string, result: SignIn): void {
  const secure = publicOrigin.startsWith("https:");
  if (result.kind === "session")
    setCookie(c, sessionCookieName(publicOrigin), result.token, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: SESSION_SECONDS,
    });
  else
    setCookie(c, mfaCookieName(publicOrigin), result.token, {
      path: mfaCookiePath,
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: MFA_SECONDS,
    });
}
