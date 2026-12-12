import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Authenticated } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { MailFailure, type Mailer } from "../../lib/mail.ts";
import { codeDigest, equalHex, isRecentSignIn, randomCode } from "../../lib/security.ts";
import { MAX_CODE_ATTEMPTS } from "../auth/email-code.ts";
import { requestNasSync } from "../nas/sync.ts";
import { emailChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

const DAY = 86_400_000;
const ACTION = "user.email.change_request";
type Tx = Prisma.TransactionClient;
type Actor = Pick<Authenticated, "sessionId" | "user">;

export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  return at < 1 ? "***" : email.slice(0, Math.min(2, at)) + "***" + email.slice(at);
}

/** Both the administrator and the owner lock User first. Consume even requests to an address
 * that later becomes current again, including changes in other browser sessions. */
export async function invalidateEmailProofs(tx: Tx, userId: string, previous: string, now: Date) {
  await tx.emailChange.updateMany({
    where: { userId, consumedAt: null },
    data: { consumedAt: now },
  });
  await tx.emailChallenge.updateMany({
    where: { userId, consumedAt: null },
    data: { consumedAt: now },
  });
  await tx.mfaChallenge.deleteMany({ where: { userId } });
  const { count } = await tx.userInvite.updateMany({
    where: { userId, consumedAt: null, revokedAt: null, mailedTo: previous },
    data: { revokedAt: now },
  });
  return count;
}

export function pendingSelfChange(db: Db | Tx, auth: Actor) {
  return db.emailChange.findFirst({
    where: {
      userId: auth.user.id,
      oldEmail: auth.user.email,
      sessionId: auth.sessionId,
      consumedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: MAX_CODE_ATTEMPTS },
    },
    orderBy: { createdAt: "desc" },
  });
}

/** Recheck the session after serializing with administrator changes and other requests. */
async function lockAccount(tx: Tx, auth: Actor, fresh: boolean) {
  const [user] = await tx.$queryRaw<{ email: string; emailVerifiedAt: Date | null }[]>`
 SELECT "email","emailVerifiedAt" FROM "User" WHERE id=${auth.user.id}::uuid
 AND "kind"='PERSON' AND "status"='ACTIVE' AND NOT "mfaRecoveryRequired" FOR UPDATE`;
  if (!user) return null;
  const [session] = await tx.$queryRaw<{ verifiedAt: Date; strongVerified: boolean }[]>`
 SELECT "verifiedAt","strongVerified" FROM "Session" WHERE id=${auth.sessionId}::uuid
 AND "userId"=${auth.user.id}::uuid AND "revokedAt" IS NULL AND "expiresAt">clock_timestamp()
 AND NOT "recoveryOnly" FOR UPDATE`;
  if (!session || (fresh && (!session.strongVerified || !isRecentSignIn(session.verifiedAt))))
    return null;
  return user;
}

type StartResult =
  | { kind: "sent"; email: string; expiresAt: Date }
  | {
      kind:
        | "email_unchanged"
        | "email_in_use"
        | "rate_limited"
        | "delivery_failed"
        | "unauthorized"
        | "concurrent_change";
    };

export async function startEmailChange(
  db: Db,
  config: Config,
  mailer: Mailer,
  auth: Actor,
  email: string,
): Promise<StartResult> {
  const userId = auth.user.id;
  const reserved = await db.$transaction(async (tx) => {
    const user = await lockAccount(tx, auth, true);
    if (!user) return "unauthorized" as const;
    if (user.email !== auth.user.email) return "concurrent_change" as const;
    const now = new Date();
    const createdAt = { gt: new Date(now.getTime() - DAY) };
    const requests = await tx.auditEvent.count({
      where: { action: ACTION, targetId: userId, createdAt },
    });
    if (requests >= 20) return "rate_limited" as const;
    const sent = await tx.emailChange.findMany({
      where: { userId, createdAt },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
      take: 10,
    });
    if (sent.length >= 10 || (sent[0] && now.getTime() - sent[0].createdAt.getTime() < 60_000))
      return "rate_limited" as const;
    const refused =
      email === user.email
        ? "email_unchanged"
        : (await tx.user.count({ where: { email } }))
          ? "email_in_use"
          : null;
    await tx.auditEvent.create({
      data: {
        actorId: userId,
        action: ACTION,
        targetType: "user",
        targetId: userId,
        outcome: refused ? "rejected" : "success",
        detail: refused ? { reason: refused } : {},
      },
    });
    if (refused) return refused;
    await tx.emailChange.updateMany({
      where: { userId, consumedAt: null },
      data: { consumedAt: now },
    });
    const id = randomUUID(),
      code = randomCode(),
      expiresAt = new Date(now.getTime() + 600_000);
    await tx.emailChange.create({
      data: {
        id,
        userId,
        sessionId: auth.sessionId,
        oldEmail: user.email,
        newEmail: email,
        expiresAt,
        createdAt: now,
        codeHash: codeDigest(config.OTP_SECRET, id, code),
      },
    });
    return { id, code, expiresAt };
  });
  if (typeof reserved === "string") return { kind: reserved };
  try {
    await mailer.send({
      to: email,
      subject: "Keyway 新信箱驗證碼",
      text: `請在原本申請變更的 Keyway 視窗輸入驗證碼 ${reserved.code}。驗證碼 10 分鐘內有效。\n\n別把驗證碼交給任何人。若你沒有申請變更，請忽略這封信。`,
      idempotencyKey: `new-email-${reserved.id}`,
    });
  } catch (error) {
    const delivery = error instanceof MailFailure ? error.kind : "unknown";
    await db.emailChange.updateMany({
      where: { id: reserved.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await db.auditEvent.create({
      data: {
        actorId: userId,
        action: "user.email.send",
        targetType: "user",
        targetId: userId,
        outcome: delivery === "unknown" ? "unknown" : "failure",
        detail: { delivery },
      },
    });
    return { kind: "delivery_failed" };
  }
  return { kind: "sent", email, expiresAt: reserved.expiresAt };
}

export async function verifyEmailChange(
  db: Db,
  config: Config,
  mailer: Mailer | null,
  auth: Actor,
  code: string,
) {
  const userId = auth.user.id;
  const result = await db
    .$transaction(async (tx) => {
      const user = await lockAccount(tx, auth, false);
      if (!user || user.email !== auth.user.email) return "invalid_code" as const;
      const row = await pendingSelfChange(tx, auth);
      if (!row) return "invalid_code" as const;
      const now = new Date();
      if (!equalHex(row.codeHash, codeDigest(config.OTP_SECRET, row.id, code))) {
        await tx.emailChange.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            ...(row.attempts + 1 >= MAX_CODE_ATTEMPTS ? { consumedAt: now } : {}),
          },
        });
        return "invalid_code" as const;
      }
      const consumed = await tx.emailChange.updateMany({
        where: { id: row.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (!consumed.count) return "invalid_code" as const;
      if (await tx.user.count({ where: { email: row.newEmail } })) return "email_in_use" as const;
      await tx.user.update({
        where: { id: userId },
        data: { email: row.newEmail, emailVerifiedAt: now },
      });
      const revokedLinks = await invalidateEmailProofs(tx, userId, user.email, now);
      const revoked = await tx.session.updateMany({
        where: { userId, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditEvent.create({
        data: {
          actorId: userId,
          action: "user.email.change",
          targetType: "user",
          targetId: userId,
          outcome: "success",
          detail: {
            from: maskEmail(user.email),
            to: maskEmail(row.newEmail),
            revokedLinks,
            sessionsRevoked: revoked.count,
          },
        },
      });
      // Self notifications are system notices. Passing actorId would suppress delivery to oneself.
      await notify(tx, emailChanged, {
        recipients: [userId],
        subject: { type: "user", id: userId },
        data: { email: row.newEmail, verified: true },
        dedupeKey: `security.email_changed:${row.id}`,
      });
      return {
        id: row.id,
        email: row.newEmail,
        previous: user.email,
        verified: user.emailVerifiedAt !== null,
      };
    })
    .catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        return "email_in_use" as const;
      throw error;
    });
  if (typeof result === "string") return result;
  requestNasSync();
  if (result.verified) {
    try {
      if (!mailer) throw new MailFailure("rejected", "Mail disabled");
      await mailer.send({
        to: result.previous,
        subject: "你的 Keyway Email 已變更",
        text: `你的 Keyway 帳號 Email 已改為 ${maskEmail(result.email)}，其他裝置已登出。\n\n若這不是你的操作，請立即聯絡管理員。`,
        idempotencyKey: `email-change-notice-${result.id}`,
      });
    } catch (error) {
      const delivery = error instanceof MailFailure ? error.kind : "unknown";
      await db.auditEvent
        .create({
          data: {
            actorId: userId,
            action: "user.email.notice",
            targetType: "user",
            targetId: userId,
            outcome: delivery === "unknown" ? "unknown" : "failure",
            detail: { delivery },
          },
        })
        .catch(() =>
          process.stderr.write("Keyway could not record a failed email change notice.\n"),
        );
    }
  }
  return { email: result.email };
}
