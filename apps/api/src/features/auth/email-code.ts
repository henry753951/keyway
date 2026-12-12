import { Prisma, type EmailCodePurpose } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { MailFailure, type Mailer } from "../../lib/mail.ts";
import { codeDigest, equalHex, randomCode } from "../../lib/security.ts";

const COOLDOWN_MS = 60_000;
const DAILY_LIMIT = 10;
const CODE_MS = 600_000;
export const MAX_CODE_ATTEMPTS = 5;

/** Who may receive a code: sign-in also activates pending accounts; re-verification is live. */
const eligible = (status: string, purpose: EmailCodePurpose) =>
  purpose === "SIGN_IN" ? status !== "DISABLED" : status === "ACTIVE";

const budgetOf = (userId: string, purpose: EmailCodePurpose) => ({ userId, purpose });

const MESSAGES: Record<EmailCodePurpose, { subject: string; noun: string }> = {
  SIGN_IN: { subject: "Keyway 登入驗證碼", noun: "登入驗證碼" },
  REAUTH: { subject: "Keyway 身分確認碼", noun: "身分確認碼" },
};

/**
 * Issues and mails a one-time code for one purpose to the account's own address, with a
 * one-minute cooldown and ten-per-day quota per purpose, so anonymous sign-in requests cannot
 * use up a signed-in person's re-verification codes. The address is read under a lock on the
 * user row, so a concurrent email change either voids this code or makes it go to the new
 * address. Delivery failures are audited.
 */
export async function issueEmailCode(
  db: Db,
  config: Config,
  mailer: Mailer,
  userId: string,
  purpose: EmailCodePurpose,
): Promise<"sent" | "limited" | "failed" | "ineligible"> {
  const now = new Date();
  let challenge: { id: string; code: string; email: string } | "ineligible" | null;
  try {
    challenge = await db.$transaction(
      async (tx) => {
        // User row first, then challenges: the same order as email change and verification.
        const [user] = await tx.$queryRaw<{ email: string; status: string }[]>`
          SELECT "email", "status"::text AS "status" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`;
        if (!user || !eligible(user.status, purpose)) return "ineligible" as const;
        const recent = await tx.emailChallenge.findFirst({
          where: budgetOf(userId, purpose),
          orderBy: { createdAt: "desc" },
        });
        if (recent && now.getTime() - recent.createdAt.getTime() < COOLDOWN_MS) return null;
        const dailyCount = await tx.emailChallenge.count({
          where: {
            ...budgetOf(userId, purpose),
            createdAt: { gt: new Date(now.getTime() - 86_400_000) },
          },
        });
        if (dailyCount >= DAILY_LIMIT) return null;
        const id = crypto.randomUUID();
        const code = randomCode();
        await tx.emailChallenge.create({
          data: {
            id,
            userId,
            purpose,
            email: user.email,
            codeHash: codeDigest(config.OTP_SECRET, id, code),
            expiresAt: new Date(now.getTime() + CODE_MS),
          },
        });
        return { id, code, email: user.email };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error)) return "limited";
    throw error;
  }
  if (challenge === "ineligible") return "ineligible";
  if (!challenge) return "limited";
  try {
    const message = MESSAGES[purpose];
    await mailer.send({
      to: challenge.email,
      subject: message.subject,
      text: `你的 Keyway ${message.noun}是 ${challenge.code}，10 分鐘內有效。\n\n若不是你本人操作，請忽略此信。`,
      idempotencyKey: challenge.id,
    });
    return "sent";
  } catch (error) {
    const delivery = error instanceof MailFailure ? error.kind : "unknown";
    try {
      await db.$transaction([
        // Keep failed requests in the cooldown/quota history. An unknown receipt may
        // follow an accepted message, so its code retains the original expiry.
        ...(delivery === "unknown"
          ? []
          : [
              db.emailChallenge.updateMany({
                where: { id: challenge.id, consumedAt: null },
                data: { consumedAt: new Date() },
              }),
            ]),
        db.auditEvent.create({
          data: {
            actorId: userId,
            action: "auth.email.send",
            targetType: "user",
            targetId: userId,
            outcome: delivery === "unknown" ? "unknown" : "failure",
            detail: { delivery },
          },
        }),
      ]);
    } catch {
      process.stderr.write("Keyway email delivery failure could not be audited.\n");
    }
    return "failed";
  }
}

/**
 * Checks a code against the account's latest unexpired challenge for this purpose, counting
 * the attempt first so guesses stay limited even when the code is right but the caller later
 * fails. Only a code mailed to the account's current address counts. Returns the challenge ID
 * to consume with consumeEmailCode in the caller's transaction, or null.
 */
export async function checkEmailCode(
  db: Db,
  config: Config,
  user: { id: string; email: string },
  purpose: EmailCodePurpose,
  code: string,
): Promise<string | null> {
  const challenge = await db.emailChallenge.findFirst({
    where: { userId: user.id, purpose },
    orderBy: { createdAt: "desc" },
  });
  if (
    !challenge ||
    challenge.email !== user.email ||
    challenge.consumedAt ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= MAX_CODE_ATTEMPTS
  )
    return null;
  const attempt = await db.emailChallenge.updateMany({
    where: {
      id: challenge.id,
      consumedAt: null,
      attempts: { lt: MAX_CODE_ATTEMPTS },
      expiresAt: { gt: new Date() },
    },
    data: { attempts: { increment: 1 } },
  });
  if (
    attempt.count !== 1 ||
    !equalHex(challenge.codeHash, codeDigest(config.OTP_SECRET, challenge.id, code))
  )
    return null;
  return challenge.id;
}

/**
 * Uses a checked code inside the caller's transaction. Locks the user row first (the order
 * email change uses, so the two cannot deadlock) and accepts the code only while it is still
 * open, for this purpose, and mailed to the address the account has now.
 */
export async function consumeEmailCode(
  tx: Prisma.TransactionClient,
  input: { challengeId: string; userId: string; purpose: EmailCodePurpose },
): Promise<boolean> {
  const [user] = await tx.$queryRaw<{ email: string; status: string }[]>`
    SELECT "email", "status"::text AS "status" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  if (!user || !eligible(user.status, input.purpose)) return false;
  const now = new Date();
  const consumed = await tx.emailChallenge.updateMany({
    where: {
      id: input.challengeId,
      userId: input.userId,
      purpose: input.purpose,
      email: user.email,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  });
  return consumed.count === 1;
}
