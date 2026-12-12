import type { Prisma } from "../../generated/prisma/client.ts";

/**
 * The one way out of an administrator MFA reset (`User.mfaRecoveryRequired`).
 *
 * While the flag is set every sign-in method yields a five-minute recovery-only session
 * (`createSession`, `finalizePasskeyLogin`) and every surface that hands out access (`/me` roles,
 * OIDC, gateway, API tokens) refuses it. Setting up a new strong factor from
 * that session — a confirmed authenticator or a registered Passkey — is the re-enrollment: it
 * clears the flag, keeps the current session restricted (the person signs in again, with the new
 * factor, for full access) and revokes every other session.
 *
 * Call it inside the transaction that stores the new factor, after the `User` row lock. Returns
 * whether the account was in recovery.
 */
export async function completeMfaRecovery(
  tx: Prisma.TransactionClient,
  input: { userId: string; sessionId: string; factor: "TOTP" | "PASSKEY" },
): Promise<boolean> {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: input.userId },
    select: { mfaRecoveryRequired: true },
  });
  if (!user.mfaRecoveryRequired) return false;
  await tx.user.update({ where: { id: input.userId }, data: { mfaRecoveryRequired: false } });
  await tx.session.update({ where: { id: input.sessionId }, data: { recoveryOnly: true } });
  await tx.session.updateMany({
    where: { userId: input.userId, id: { not: input.sessionId }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await tx.auditEvent.create({
    data: {
      actorId: input.userId,
      action: "mfa.recovery.complete",
      targetType: "user",
      targetId: input.userId,
      outcome: "success",
      detail: { factor: input.factor },
    },
  });
  return true;
}
