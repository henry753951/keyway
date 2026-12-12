import type { Db } from "../../lib/db.ts";
import { MailFailure, type Mailer } from "../../lib/mail.ts";
import { sessionDigest } from "../../lib/security.ts";
import { INVITE_SECONDS } from "./invites.ts";

/**
 * Mails an invite link to the account's own address, after the link was committed. A failed
 * send leaves the link valid (the administrator can still copy it) and is audited without the
 * link itself.
 */
export async function mailInvite(
  db: Db,
  mailer: Mailer,
  input: {
    userId: string;
    actorId: string;
    to: string;
    displayName: string;
    url: string;
    token: string;
    purpose: "ACTIVATE" | "RECOVERY";
  },
): Promise<"sent" | "failed"> {
  const activate = input.purpose === "ACTIVATE";
  // The reader's time zone is unknown, so the validity is a length, not a date.
  const days = Math.round(INVITE_SECONDS / 86_400);
  try {
    await mailer.send({
      to: input.to,
      subject: activate ? "你的 Keyway 帳號邀請" : "Keyway 登入方式重設連結",
      text: [
        `${input.displayName} 你好：`,
        "",
        activate
          ? "管理員為你建立了 Keyway 帳號。打開下面的連結，設定 Passkey 或連結帳號即可登入："
          : "管理員為你的 Keyway 帳號發出了重設連結。打開下面的連結，可加入新的登入方式：",
        "",
        input.url,
        "",
        `連結只能使用一次，${days} 天內有效。若你沒有預期收到這封信，請忽略並告知管理員。`,
      ].join("\n"),
      idempotencyKey: `invite-${sessionDigest(input.token).slice(0, 32)}`,
    });
    // Accepting a mailed link proves this mailbox, as long as the address is still the same.
    await db.userInvite
      .updateMany({
        where: { tokenHash: sessionDigest(input.token) },
        data: { mailedTo: input.to },
      })
      .catch(() => undefined);
    return "sent";
  } catch (error) {
    const delivery = error instanceof MailFailure ? error.kind : "unknown";
    try {
      await db.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "user.invite_email",
          targetType: "user",
          targetId: input.userId,
          outcome: delivery === "unknown" ? "unknown" : "failure",
          detail: { delivery, purpose: input.purpose },
        },
      });
    } catch {
      process.stderr.write("Keyway invite email failure could not be audited.\n");
    }
    return "failed";
  }
}
