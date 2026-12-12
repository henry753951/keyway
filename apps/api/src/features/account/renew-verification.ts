import type { Prisma } from "../../generated/prisma/client.ts";
import type { Authenticated } from "../../http/context.ts";

/** Thrown inside a transaction to roll back factor use when the session itself has ended. */
export class SessionEnded extends Error {}

/**
 * Renews this session's verification time after one of the account's methods proved it is
 * still the same person; the caller's transaction rolls back if the session is gone. Never
 * creates a session or extends its lifetime.
 */
export async function renewVerification(
  tx: Prisma.TransactionClient,
  auth: Authenticated,
  detail: Record<string, string>,
): Promise<Date> {
  const now = new Date();
  const renewed = await tx.session.updateMany({
    where: {
      id: auth.sessionId,
      userId: auth.user.id,
      revokedAt: null,
      expiresAt: { gt: now },
      user: { status: "ACTIVE" },
    },
    data: {
      verifiedAt: now,
      strongVerified: detail.factor === "totp" || detail.factor === "passkey",
    },
  });
  if (renewed.count !== 1) throw new SessionEnded();
  await tx.auditEvent.create({
    data: {
      actorId: auth.user.id,
      action: "auth.reauth",
      targetType: "session",
      targetId: auth.sessionId,
      outcome: "success",
      detail,
    },
  });
  return now;
}
