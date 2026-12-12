import type { Db } from "../../lib/db.ts";
import { passkeyProvider } from "../account/passkey-providers.ts";
import { passkeyAdded } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { noticeNewDevice } from "./new-device.ts";
import { completeMfaRecovery } from "./mfa-recovery.ts";
import { RECENT_SIGN_IN_MS, RECOVERY_SESSION_SECONDS } from "../../lib/security.ts";

type RegisteredCredential = {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  aaguid: string | null;
};

export type RegisteredPasskey = {
  id: string;
  nickname: string | null;
  aaguid: string | null;
  deviceType: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  credentialId: string;
  publicKey: Uint8Array;
};

/** Consumes the registration challenge and stores the credential, if the sign-in is recent. */
export async function finalizePasskeyRegistration(
  db: Db,
  input: {
    challengeId: string;
    sessionId: string;
    userId: string;
    credential: RegisteredCredential;
  },
): Promise<RegisteredPasskey | null> {
  return db.$transaction(async (tx) => {
    const now = new Date();
    // Serialized with an MFA reset (the same User row lock): a reset after this point waits.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
    // A recovery session may register: that is how it re-enrolls.
    const session = await tx.session.count({
      where: {
        id: input.sessionId,
        userId: input.userId,
        revokedAt: null,
        expiresAt: { gt: now },
        verifiedAt: { gte: new Date(now.getTime() - RECENT_SIGN_IN_MS) },
        user: { status: "ACTIVE" },
        OR: [
          { recoveryOnly: false, user: { mfaRecoveryRequired: false } },
          { recoveryOnly: true, user: { mfaRecoveryRequired: true } },
        ],
      },
    });
    if (!session) return null;
    const consumed = await tx.passkeyChallenge.updateMany({
      where: {
        id: input.challengeId,
        userId: input.userId,
        purpose: "REGISTER",
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) return null;
    const saved = await tx.passkeyCredential.create({
      data: {
        userId: input.userId,
        credentialId: input.credential.id,
        publicKey: Buffer.from(input.credential.publicKey),
        counter: input.credential.counter,
        transports: input.credential.transports,
        deviceType: input.credential.deviceType,
        backedUp: input.credential.backedUp,
        aaguid: input.credential.aaguid,
      },
      select: {
        id: true,
        nickname: true,
        aaguid: true,
        deviceType: true,
        backedUp: true,
        createdAt: true,
        lastUsedAt: true,
        credentialId: true,
        publicKey: true,
      },
    });
    await completeMfaRecovery(tx, {
      userId: input.userId,
      sessionId: input.sessionId,
      factor: "PASSKEY",
    });
    await tx.auditEvent.create({
      data: {
        actorId: input.userId,
        action: "passkey.register",
        targetType: "passkey",
        targetId: saved.id,
        outcome: "success",
      },
    });
    // No actor: a security notice also goes to the person who made the change.
    await notify(tx, passkeyAdded, {
      recipients: [input.userId],
      subject: { type: "passkey", id: saved.id },
      data: { provider: passkeyProvider(saved.aaguid)?.name ?? null },
      dedupeKey: `security.passkey_added:${saved.id}`,
      originSessions: [input.sessionId],
    });
    return saved;
  });
}

export async function finalizePasskeyLogin(
  db: Db,
  input: {
    challengeId: string;
    credentialId: string;
    userId: string;
    oldCounter: number;
    newCounter: number;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
  },
): Promise<boolean> {
  const stale = new Error("stale_passkey_credential");
  try {
    return await db.$transaction(async (tx) => {
      const now = new Date();
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: input.userId } });
      if (!user || user.status !== "ACTIVE") return false;
      const consumed = await tx.passkeyChallenge.updateMany({
        where: {
          id: input.challengeId,
          purpose: "AUTHENTICATE",
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) return false;
      const credential = await tx.passkeyCredential.updateMany({
        where: { id: input.credentialId, userId: input.userId, counter: input.oldCounter },
        data: { counter: input.newCounter, lastUsedAt: now },
      });
      if (credential.count !== 1) throw stale;
      const session = await tx.session.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          authMethod: "PASSKEY",
          strongVerified: true,
          recoveryOnly: user.mfaRecoveryRequired,
          userAgent: input.userAgent,
          ipAddress: input.ipAddress,
          expiresAt: user.mfaRecoveryRequired
            ? new Date(now.getTime() + RECOVERY_SESSION_SECONDS * 1000)
            : input.expiresAt,
        },
        select: { id: true },
      });
      await noticeNewDevice(tx, {
        userId: input.userId,
        sessionId: session.id,
        method: "PASSKEY",
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });
      await tx.auditEvent.create({
        data: {
          actorId: input.userId,
          action: "auth.passkey",
          targetType: "user",
          targetId: input.userId,
          outcome: "success",
        },
      });
      return true;
    });
  } catch (error) {
    if (error === stale) return false;
    throw error;
  }
}
