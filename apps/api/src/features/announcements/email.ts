import { createHash } from "node:crypto";
import { z } from "zod";
import type { AnnouncementEmailState, Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { createMailer, MailFailure, type Mailer } from "../../lib/mail.ts";
import { every, type JobCoordination } from "../../lib/schedule.ts";
import { excerpt } from "./markdown.ts";
import type { Audience } from "./service.ts";

const eligible = { kind: "PERSON", status: { not: "DISABLED" } } as const;
const addressHash = (address: string) => createHash("sha256").update(address).digest("hex");

/** Snapshot the intended people, including invitees, without putting addresses into a job. */
export async function emailAudience(
  db: Pick<Prisma.TransactionClient, "user">,
  posterId: string,
  audience: Audience,
) {
  const people = await db.user.findMany({
    where: {
      ...eligible,
      id: { not: posterId },
      ...(audience.all
        ? {}
        : {
            OR: [
              { id: { in: audience.userIds } },
              { roles: { some: { roleId: { in: audience.roleIds } } } },
            ],
          }),
    },
    select: { id: true, email: true },
  });
  return people
    .filter((person) => z.email().safeParse(person.email).success)
    .map((person) => ({ userId: person.id, addressHash: addressHash(person.email) }));
}

export async function emailProgress(db: Db, announcementId: string) {
  const totals = { pending: 0, sent: 0, failed: 0, skipped: 0, unknown: 0 };
  const counts = await db.announcementEmail.groupBy({
    by: ["state"],
    where: { announcementId },
    _count: true,
  });
  for (const { state, _count } of counts) {
    if (state === "PENDING" || state === "SENDING") totals.pending += _count;
    else if (state === "SENT") totals.sent += _count;
    else if (state === "FAILED") totals.failed += _count;
    else if (state === "SKIPPED") totals.skipped += _count;
    else totals.unknown += _count;
  }
  return totals;
}

const retryMinutes = [1, 5, 30, 120];
const day = 86_400_000;

async function sendOne(
  db: Db,
  mailer: Mailer,
  origin: string,
  announcementId: string,
  userId: string,
  now: Date,
) {
  const identity = { announcementId, userId };
  // Claim immediately before delivery. Never hold a transaction across provider I/O.
  const claimed = await db.announcementEmail.updateMany({
    where: { ...identity, state: "PENDING", nextAt: { lte: now } },
    data: {
      state: "SENDING",
      attempts: { increment: 1 },
      nextAt: new Date(now.getTime() + 5 * 60_000),
    },
  });
  if (!claimed.count) return;
  const row = await db.announcementEmail.findFirst({
    where: {
      ...identity,
      state: "SENDING",
      user: eligible,
      announcement: {
        forceEmail: true,
        createdAt: { gt: new Date(now.getTime() - day) },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          {
            OR: [
              { audienceAll: true },
              { people: { some: { userId } } },
              { roles: { some: { role: { users: { some: { userId } } } } } },
            ],
          },
        ],
      },
    },
    select: {
      addressHash: true,
      attempts: true,
      user: { select: { email: true, emailVerifiedAt: true, status: true } },
      announcement: { select: { title: true, body: true } },
    },
  });
  let state: AnnouncementEmailState = "SKIPPED";
  let nextAt = now;
  if (row && row.addressHash === addressHash(row.user.email)) {
    const verified = row.user.status === "ACTIVE" && row.user.emailVerifiedAt !== null;
    const link = new URL(`/announcements/a/${announcementId}`, origin).href;
    // Pending and unverified addresses must never receive audience-restricted content or sign-in tokens.
    const text = verified
      ? `${row.announcement.title}\n\n${excerpt(row.announcement.body, 500)}\n\n查看公告\n${link}`
      : `有一則新公告。請先完成帳號啟用，再登入查看。\n\n${link}`;
    try {
      await mailer.send({
        to: row.user.email,
        subject: "Keyway · 新公告",
        text,
        idempotencyKey: `announcement-${announcementId}-${userId}`,
      });
      state = "SENT";
    } catch (error) {
      const kind = error instanceof MailFailure ? error.kind : "unknown";
      const delay = retryMinutes[row.attempts - 1];
      if (kind === "limited" && delay !== undefined) {
        nextAt = new Date(now.getTime() + delay * 60_000);
        state = "PENDING";
      } else state = kind === "unknown" ? "UNKNOWN" : "FAILED";
    }
  }
  await db.announcementEmail.updateMany({
    where: { ...identity, state: "SENDING" },
    data: { state, nextAt, sentAt: state === "SENT" ? now : null },
  });
}

/** SMTP lacks idempotency. Interrupted sends have an unknown outcome, never auto-replay them. */
export async function deliverAnnouncementEmails(
  db: Db,
  mailer: Mailer,
  origin: string,
  clock = () => new Date(),
) {
  const now = clock();
  await db.announcementEmail.updateMany({
    where: { state: "SENDING", nextAt: { lte: now } },
    data: { state: "UNKNOWN" },
  });
  const batch = await db.announcementEmail.findMany({
    where: { state: "PENDING", nextAt: { lte: now } },
    select: { announcementId: true, userId: true },
    orderBy: [{ nextAt: "asc" }, { announcementId: "asc" }, { userId: "asc" }],
    take: 30,
  });
  for (const { announcementId, userId } of batch)
    await sendOne(db, mailer, origin, announcementId, userId, clock());
}

export function startAnnouncementEmails(db: Db, config: Config, coordination: JobCoordination) {
  const mailer = createMailer(config);
  if (!mailer) return;
  return every(
    "announcement email",
    10_000,
    () => deliverAnnouncementEmails(db, mailer, config.PUBLIC_ORIGIN),
    { locks: coordination.locks },
  );
}
