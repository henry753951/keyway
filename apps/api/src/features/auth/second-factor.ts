import type { Prisma } from "../../generated/prisma/client.ts";
import { decryptSecret, recoveryCodeHash, totpStep } from "../../lib/mfa.ts";

export type SecondFactor = "totp" | "recovery_code";

/**
 * Uses one authenticator code (never a step already used) or one unused recovery code, inside
 * the caller's transaction so a later failure rolls the use back. Shared by sign-in and
 * re-verification so both enforce the same rules. Returns the factor used, or null.
 */
export async function consumeSecondFactor(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    key: Buffer | null;
    otpSecret: string;
    code: string | undefined;
    recoveryCode: string | undefined;
    now: Date;
  },
): Promise<SecondFactor | null> {
  const { userId } = input;
  if (input.code !== undefined && input.key) {
    const totp = await tx.totpCredential.findUnique({ where: { userId } });
    if (!totp?.confirmedAt) return null;
    const step = totpStep(
      decryptSecret(input.key, totp.secretCiphertext),
      input.code,
      totp.lastUsedStep,
    );
    if (step === null) return null;
    const used = await tx.totpCredential.updateMany({
      where: {
        userId,
        secretCiphertext: totp.secretCiphertext,
        confirmedAt: { not: null },
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      data: { lastUsedStep: step },
    });
    return used.count === 1 ? "totp" : null;
  }
  if (input.recoveryCode !== undefined) {
    const used = await tx.recoveryCode.updateMany({
      where: {
        userId,
        codeHash: recoveryCodeHash(input.otpSecret, input.recoveryCode),
        usedAt: null,
      },
      data: { usedAt: input.now },
    });
    return used.count === 1 ? "recovery_code" : null;
  }
  return null;
}
