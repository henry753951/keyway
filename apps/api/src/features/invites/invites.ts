import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { sessionDigest, sessionToken } from "../../lib/security.ts";
import { accountActivated, userActivated } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/**
 * Invite links: how a new account gets its first sign-in method. An administrator issues a link
 * and hands it over, or Keyway mails it when mail is configured. A link is single-use, expires
 * after INVITE_SECONDS and is revoked when a newer one is issued for the same account.
 * ACTIVATE links are for accounts that were never activated; RECOVERY links let an active
 * account that lost its sign-in methods add a new one.
 */
export const INVITE_SECONDS = 7 * 86_400;

export type InvitePurpose = "ACTIVATE" | "RECOVERY";
type Client = Db | Prisma.TransactionClient;

export const invitePath = (token: string) => `/invite/${token}`;

/** Revokes any open link for the account and issues a new one. Returns the raw token once. */
export async function issueInvite(
  tx: Prisma.TransactionClient,
  /** actorId null: issued by the host operator (bootstrap). */
  input: { userId: string; actorId: string | null; purpose: InvitePurpose },
): Promise<{ token: string; expiresAt: Date }> {
  const now = new Date();
  await tx.userInvite.updateMany({
    where: { userId: input.userId, consumedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const token = sessionToken();
  const expiresAt = new Date(now.getTime() + INVITE_SECONDS * 1000);
  await tx.userInvite.create({
    data: {
      userId: input.userId,
      tokenHash: sessionDigest(token),
      purpose: input.purpose,
      createdById: input.actorId,
      expiresAt,
    },
  });
  await tx.auditEvent.create({
    data: {
      actorId: input.actorId,
      action: "user.invite_link",
      targetType: "user",
      targetId: input.userId,
      outcome: "issued",
      detail: { purpose: input.purpose },
    },
  });
  return { token, expiresAt };
}

/** Revokes the account's open link, if any. */
export async function revokeInvites(
  tx: Prisma.TransactionClient,
  input: { userId: string; actorId: string },
): Promise<number> {
  const { count } = await tx.userInvite.updateMany({
    where: { userId: input.userId, consumedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count)
    await tx.auditEvent.create({
      data: {
        actorId: input.actorId,
        action: "user.invite_link",
        targetType: "user",
        targetId: input.userId,
        outcome: "revoked",
      },
    });
  return count;
}

/** The account's open link (for showing its state; the raw token is never stored). */
export function openInvite(db: Client, userId: string) {
  return db.userInvite.findFirst({
    where: { userId, consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, purpose: true, expiresAt: true, createdAt: true },
  });
}

/** An open, unexpired link and its account, which must not be disabled. */
export async function findInvite(db: Client, token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const invite = await db.userInvite.findUnique({
    where: { tokenHash: sessionDigest(token) },
    include: { user: true },
  });
  if (
    !invite ||
    invite.consumedAt ||
    invite.revokedAt ||
    invite.expiresAt <= new Date() ||
    invite.user.kind !== "PERSON" ||
    invite.user.status === "DISABLED"
  )
    return null;
  return invite;
}

/**
 * Marks the link used and activates the account, inside the caller's transaction (which also
 * stores the new sign-in method). Returns false when the link was used, revoked or expired
 * concurrently, so the caller rolls back.
 */
export async function consumeInvite(
  tx: Prisma.TransactionClient,
  input: { inviteId: string; userId: string; method: string },
): Promise<boolean> {
  const now = new Date();
  // Serializes with a concurrent issue, revoke or the other method of the same link.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  const { count } = await tx.userInvite.updateMany({
    where: {
      id: input.inviteId,
      userId: input.userId,
      consumedAt: null,
      revokedAt: null,
      expiresAt: { gt: now },
      user: { status: { not: "DISABLED" } },
    },
    data: { consumedAt: now },
  });
  if (count !== 1) return false;
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId } });
  const invite = await tx.userInvite.findUniqueOrThrow({ where: { id: input.inviteId } });
  // A link that was mailed to the address the account still has proves that mailbox; a link
  // an administrator copied by hand proves nothing about the address.
  if (invite.mailedTo !== null && invite.mailedTo === user.email)
    await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
  if (user.status === "PENDING") {
    await tx.user.update({
      where: { id: user.id },
      data: { status: "ACTIVE", activatedAt: user.activatedAt ?? now },
    });
    await notify(tx, accountActivated, {
      recipients: [user.id],
      subject: { type: "user", id: user.id },
      data: { by: "self" },
      dedupeKey: `account.activated:${input.inviteId}`,
    });
    await notify(tx, userActivated, {
      recipients: await adminRecipients(tx),
      subject: { type: "user", id: user.id },
      actorId: user.id,
      data: { username: user.username, displayName: user.displayName },
      dedupeKey: `membership.user_activated:${input.inviteId}`,
    });
  }
  await tx.auditEvent.create({
    data: {
      actorId: user.id,
      action: "user.invite_accept",
      targetType: "user",
      targetId: user.id,
      outcome: "success",
      detail: { method: input.method },
    },
  });
  return true;
}
