import { LIMITS } from "../../lib/api-policy.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { takeHit, type RateLimit } from "../../lib/rate-limit.ts";
import { announcementPosted } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import type { AnnouncementCategoryKey } from "./categories.ts";
import { emailAudience, emailProgress } from "./email.ts";
import { excerpt } from "./markdown.ts";

/**
 * 公告: only administrators can select everyone. Members can choose roles or people. Visibility
 * follows the audience as it is now (a role's new member sees its older posts); notifications go
 * to the audience as it was when posting. Administrators see and may delete every announcement;
 * only the author edits one. Explicit email has its own address-checked delivery queue.
 */

export type Viewer = { userId: string; roleKeys: readonly string[]; isAdmin: boolean };

/** Posting needs a role; the audience decides who reads. */
export const canPost = (viewer: Viewer) => viewer.isAdmin || viewer.roleKeys.includes("member");

/** Independent budgets. Failed posts roll back all their fixed-window hits. */
export const postLimits = {
  admin: { hour: LIMITS.announcementPerHour, day: LIMITS.announcementPerDay },
  member: { day: LIMITS.announcementMemberDay, site: LIMITS.announcementSite },
} as const;
export type PostLimitScope = "hour" | "day" | "site";

const builtInRoleName: Record<string, string> = { member: "成員", admin: "管理員" };
export const roleName = (role: { key: string; label: string }) =>
  builtInRoleName[role.key] ?? role.label;

/** Who may read an announcement: its audience, its author, and administrators. */
export function visibleWhere(viewer: Viewer): Prisma.AnnouncementWhereInput {
  if (viewer.isAdmin) return {};
  return {
    OR: [
      { authorId: viewer.userId },
      { audienceAll: true },
      { people: { some: { userId: viewer.userId } } },
      ...(viewer.roleKeys.length
        ? [{ roles: { some: { role: { key: { in: [...viewer.roleKeys] } } } } }]
        : []),
    ],
  };
}

const current = (now: Date): Prisma.AnnouncementWhereInput => ({
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

export type Audience = { all: boolean; roleIds: string[]; userIds: string[] };

/** People who can receive: active accounts. */
const receivable = { status: "ACTIVE" } as const;

/** The audience's people right now, the poster included (notify() leaves the actor out). */
export async function audienceMembers(
  db: Pick<Prisma.TransactionClient, "user">,
  audience: Audience,
): Promise<string[]> {
  const rows = await db.user.findMany({
    where: audience.all
      ? receivable
      : {
          ...receivable,
          OR: [
            { id: { in: audience.userIds } },
            { roles: { some: { roleId: { in: audience.roleIds } } } },
          ],
        },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export type AudienceProblem = "audience_empty" | "unknown_role" | "unknown_person";

/** Checks the named roles and people exist; null when the audience is usable. */
export async function checkAudience(
  db: Pick<Db, "role" | "user">,
  audience: Audience,
): Promise<AudienceProblem | null> {
  if (!audience.all && !audience.roleIds.length && !audience.userIds.length)
    return "audience_empty";
  if (audience.roleIds.length) {
    const found = await db.role.count({ where: { id: { in: audience.roleIds } } });
    if (found !== new Set(audience.roleIds).size) return "unknown_role";
  }
  if (audience.userIds.length) {
    const found = await db.user.count({ where: { ...receivable, id: { in: audience.userIds } } });
    if (found !== new Set(audience.userIds).size) return "unknown_person";
  }
  return null;
}

/** Who an announcement would reach, for 「12 人」 before posting. */
export async function audienceReach(db: Db, posterId: string, audience: Audience) {
  const people = (await audienceMembers(db, audience)).filter((id) => id !== posterId);
  const pushOff = people.length
    ? await db.notificationPreference.count({
        where: {
          userId: { in: people },
          category: "announcements",
          channel: "PUSH",
          enabled: false,
        },
      })
    : 0;
  return {
    recipients: people.length,
    pushOff,
    emailRecipients: (await emailAudience(db, posterId, audience)).length,
  };
}

export type AnnouncementInput = {
  title: string;
  body: string;
  category: AnnouncementCategoryKey | null;
  pinned: boolean;
  maintenance: { start: string; end: string } | null;
  expiresAt: string | null;
};
export type NewAnnouncement = AnnouncementInput & {
  audience: Audience;
  push: boolean;
  forceEmail?: boolean | undefined;
};

export type PostResult =
  | { ok: true; id: string; recipients: number }
  | { ok: false; error: "rate_limited"; scope: PostLimitScope; limit: number; retryAt: Date };

/** Thrown inside the posting transaction so a refused post counts against no limit. */
class Limited extends Error {
  readonly scope: PostLimitScope;
  readonly retryAt: Date;
  readonly limit: number;
  constructor(scope: PostLimitScope, retryAt: Date, limit: number) {
    super("rate_limited");
    this.limit = limit;
    this.scope = scope;
    this.retryAt = retryAt;
  }
}

/**
 * Posts one announcement and notifies its audience in the same transaction. Each limit's bucket
 * row stays locked until the transaction ends, so racing posts are counted one at a time; a post
 * over any limit rolls back, its hits included.
 */
export async function postAnnouncement(
  db: Db,
  viewer: Viewer,
  input: NewAnnouncement,
  now = new Date(),
): Promise<PostResult> {
  try {
    return await db.$transaction(async (tx) => {
      const buckets: [PostLimitScope, RateLimit, string][] = viewer.isAdmin
        ? [
            ["hour", postLimits.admin.hour, viewer.userId],
            ["day", postLimits.admin.day, viewer.userId],
          ]
        : [
            ["day", postLimits.member.day, viewer.userId],
            ["site", postLimits.member.site, "all"],
          ];
      for (const [scope, limit, subject] of buckets) {
        const hit = await takeHit(tx, limit, subject);
        if (hit.over) throw new Limited(scope, hit.windowEnd, limit.limit);
      }
      const created = await tx.announcement.create({
        data: {
          authorId: viewer.userId,
          title: input.title,
          body: input.body,
          category: input.category,
          pinned: input.pinned,
          maintenanceStart: input.maintenance ? new Date(input.maintenance.start) : null,
          maintenanceEnd: input.maintenance ? new Date(input.maintenance.end) : null,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          audienceAll: input.audience.all,
          push: input.push,
          forceEmail: input.forceEmail ?? false,
          createdAt: now,
          ...(input.audience.all
            ? {}
            : {
                roles: {
                  create: [...new Set(input.audience.roleIds)].map((roleId) => ({ roleId })),
                },
                people: {
                  create: [...new Set(input.audience.userIds)].map((userId) => ({ userId })),
                },
              }),
        },
        select: { id: true },
      });
      const recipients = await audienceMembers(tx, input.audience);
      const emailRecipients = input.forceEmail
        ? await emailAudience(tx, viewer.userId, input.audience)
        : [];
      if (emailRecipients.length)
        await tx.announcementEmail.createMany({
          data: emailRecipients.map((person) => ({ ...person, announcementId: created.id })),
          skipDuplicates: true,
        });
      const notified = await notify(tx, announcementPosted, {
        recipients,
        subject: { type: "announcement", id: created.id },
        actorId: viewer.userId,
        data: {
          title: input.title,
          excerpt: excerpt(input.body, 200),
          category: input.category,
          maintenance: input.maintenance,
          push: input.push,
        },
        dedupeKey: `announcement.posted:${created.id}`,
      });
      const reach = recipients.filter((id) => id !== viewer.userId).length;
      await tx.announcement.update({ where: { id: created.id }, data: { recipientCount: reach } });
      await tx.auditEvent.create({
        data: {
          actorId: viewer.userId,
          action: "announcement.create",
          targetType: "announcement",
          targetId: created.id,
          outcome: "success",
          detail: {
            admin: viewer.isAdmin,
            title: input.title,
            audience: input.audience.all
              ? "all"
              : { roles: input.audience.roleIds.length, people: input.audience.userIds.length },
            recipients: reach,
            notified,
            forceEmail: input.forceEmail ?? false,
            emailRecipients: emailRecipients.length,
            push: input.push,
            pinned: input.pinned,
          },
          createdAt: now,
        },
      });
      return { ok: true as const, id: created.id, recipients: reach };
    });
  } catch (error) {
    if (!(error instanceof Limited)) throw error;
    return {
      ok: false,
      error: "rate_limited",
      scope: error.scope,
      limit: error.limit,
      retryAt: error.retryAt,
    };
  }
}

export type EditResult = "ok" | "not_found" | "forbidden";

/** The author edits the text, category, pin, maintenance window and expiry; nobody is notified again. */
export async function editAnnouncement(
  db: Db,
  viewer: Viewer,
  id: string,
  patch: { [Key in keyof AnnouncementInput]?: AnnouncementInput[Key] | undefined },
): Promise<EditResult> {
  return db.$transaction(async (tx) => {
    const found = await tx.announcement.findFirst({
      where: { id, ...visibleWhere(viewer) },
      select: { authorId: true },
    });
    if (!found) return "not_found";
    if (found.authorId !== viewer.userId) return "forbidden";
    const changed = Object.keys(patch).filter(
      (key) => patch[key as keyof AnnouncementInput] !== undefined,
    );
    await tx.announcement.update({
      where: { id },
      data: {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
        ...(patch.maintenance !== undefined
          ? {
              maintenanceStart: patch.maintenance ? new Date(patch.maintenance.start) : null,
              maintenanceEnd: patch.maintenance ? new Date(patch.maintenance.end) : null,
            }
          : {}),
        ...(patch.expiresAt !== undefined
          ? { expiresAt: patch.expiresAt ? new Date(patch.expiresAt) : null }
          : {}),
        editedAt: new Date(),
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: viewer.userId,
        action: "announcement.update",
        targetType: "announcement",
        targetId: id,
        outcome: "success",
        detail: { fields: changed },
      },
    });
    return "ok";
  });
}

const subjectOf = (id: string) => ({ subjectType: "announcement", subjectId: id });

/** What deleting takes with it: the recipients' inbox items and pushes not yet sent. */
export async function deletionImpact(db: Db, viewer: Viewer, id: string) {
  const found = await db.announcement.findFirst({
    where: { id, ...visibleWhere(viewer) },
    select: { authorId: true, recipientCount: true, _count: { select: { reads: true } } },
  });
  if (!found) return "not_found" as const;
  if (found.authorId !== viewer.userId && !viewer.isAdmin) return "forbidden" as const;
  const [notifications, unread, pending, queuedEmails] = await Promise.all([
    db.notification.count({ where: subjectOf(id) }),
    db.notification.count({ where: { ...subjectOf(id), readAt: null, archivedAt: null } }),
    db.notificationDelivery.count({ where: { state: "PENDING", notification: subjectOf(id) } }),
    db.announcementEmail.count({ where: { announcementId: id, state: "PENDING" } }),
  ]);
  return {
    recipients: found.recipientCount,
    reads: found._count.reads,
    notifications,
    unread,
    pendingDeliveries: pending + queuedEmails,
  };
}

/** Deleting is never refused: the author or an administrator; the inbox items go with it. */
export async function deleteAnnouncement(
  db: Db,
  viewer: Viewer,
  id: string,
): Promise<"ok" | "not_found" | "forbidden"> {
  return db.$transaction(async (tx) => {
    const found = await tx.announcement.findFirst({
      where: { id, ...visibleWhere(viewer) },
      select: { authorId: true, title: true, recipientCount: true },
    });
    if (!found) return "not_found";
    if (found.authorId !== viewer.userId && !viewer.isAdmin) return "forbidden";
    const removed = await tx.notification.deleteMany({ where: subjectOf(id) });
    await tx.announcement.delete({ where: { id } });
    await tx.auditEvent.create({
      data: {
        actorId: viewer.userId,
        action: "announcement.delete",
        targetType: "announcement",
        targetId: id,
        outcome: "success",
        detail: {
          title: found.title,
          recipients: found.recipientCount,
          notifications: removed.count,
          byAuthor: found.authorId === viewer.userId,
        },
      },
    });
    return "ok";
  });
}

/** Unread: visible, current, someone else's, and posted since the reader joined. */
export async function unreadWhere(
  db: Pick<Db, "user">,
  viewer: Viewer,
  now = new Date(),
): Promise<Prisma.AnnouncementWhereInput> {
  const me = await db.user.findUnique({
    where: { id: viewer.userId },
    select: { createdAt: true },
  });
  return {
    AND: [
      visibleWhere(viewer),
      current(now),
      { OR: [{ authorId: null }, { authorId: { not: viewer.userId } }] },
    ],
    createdAt: { gte: me?.createdAt ?? now },
    reads: { none: { userId: viewer.userId } },
  };
}

export async function unreadCount(db: Db, viewer: Viewer, now = new Date()): Promise<number> {
  return db.announcement.count({ where: await unreadWhere(db, viewer, now) });
}

/** Marks some (or, without ids, every unread) announcements read, and their inbox items too. */
export async function markRead(
  db: Db,
  viewer: Viewer,
  ids: string[] | null,
  now = new Date(),
): Promise<number> {
  const where: Prisma.AnnouncementWhereInput = ids
    ? { id: { in: ids }, ...visibleWhere(viewer) }
    : await unreadWhere(db, viewer, now);
  const rows = await db.announcement.findMany({ where, select: { id: true }, take: 1000 });
  if (!rows.length) return 0;
  const found = rows.map((row) => row.id);
  await db.$transaction([
    db.announcementRead.createMany({
      data: found.map((announcementId) => ({ announcementId, userId: viewer.userId, readAt: now })),
      skipDuplicates: true,
    }),
    db.notification.updateMany({
      where: {
        recipientId: viewer.userId,
        subjectType: "announcement",
        subjectId: { in: found },
        readAt: null,
      },
      data: { readAt: now },
    }),
  ]);
  return found.length;
}

/** The newest announcements one may see: pinned first, then newest first. */
export const LIST_LIMIT = 200;

const listSelect = {
  id: true,
  title: true,
  body: true,
  category: true,
  pinned: true,
  maintenanceStart: true,
  maintenanceEnd: true,
  expiresAt: true,
  createdAt: true,
  editedAt: true,
  authorId: true,
  author: { select: { id: true, username: true, displayName: true } },
} satisfies Prisma.AnnouncementSelect;

type ListRow = Prisma.AnnouncementGetPayload<{ select: typeof listSelect }>;

function summary(row: ListRow, viewer: Viewer) {
  return {
    id: row.id,
    title: row.title,
    excerpt: excerpt(row.body),
    category: row.category,
    pinned: row.pinned,
    maintenance:
      row.maintenanceStart && row.maintenanceEnd
        ? { start: row.maintenanceStart.toISOString(), end: row.maintenanceEnd.toISOString() }
        : null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    author: row.author,
    mine: row.authorId === viewer.userId,
  };
}

export async function listAnnouncements(
  db: Db,
  viewer: Viewer,
  status: "current" | "expired",
  now = new Date(),
) {
  const where: Prisma.AnnouncementWhereInput = {
    AND: [visibleWhere(viewer), status === "current" ? current(now) : { expiresAt: { lte: now } }],
  };
  const [rows, unreadIds] = await Promise.all([
    db.announcement.findMany({
      where,
      orderBy: [{ pinned: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: LIST_LIMIT,
      select: listSelect,
    }),
    db.announcement.findMany({
      where: await unreadWhere(db, viewer, now),
      select: { id: true },
      take: 1000,
    }),
  ]);
  const unread = new Set(unreadIds.map((row) => row.id));
  return {
    items: rows.map((row) => ({ ...summary(row, viewer), read: !unread.has(row.id) })),
    unread: unread.size,
  };
}

/** One announcement with its audience and what the viewer may do with it. */
export async function announcementDetail(db: Db, viewer: Viewer, id: string, now = new Date()) {
  const row = await db.announcement.findFirst({
    where: { id, ...visibleWhere(viewer) },
    select: {
      ...listSelect,
      audienceAll: true,
      push: true,
      forceEmail: true,
      recipientCount: true,
      roles: { select: { role: { select: { id: true, key: true, label: true } } } },
      people: { select: { user: { select: { id: true, username: true, displayName: true } } } },
      reads: { where: { userId: viewer.userId }, select: { readAt: true } },
    },
  });
  if (!row) return null;
  const mine = row.authorId === viewer.userId;
  return {
    ...summary(row, viewer),
    body: row.body,
    read: mine || row.reads.length > 0,
    expired: Boolean(row.expiresAt && row.expiresAt <= now),
    audience: {
      all: row.audienceAll,
      roles: row.roles.map(({ role }) => ({ id: role.id, name: roleName(role) })),
      people: row.people.map(({ user }) => user),
    },
    delivery: {
      push: row.push,
      recipients: row.recipientCount,
      forceEmail: row.forceEmail,
      ...(row.forceEmail && (mine || viewer.isAdmin) ? { email: await emailProgress(db, id) } : {}),
    },
    can: { edit: mine, delete: mine || viewer.isAdmin },
  };
}

/** Roles and people one may address, for the audience picker. */
export async function audienceOptions(db: Db) {
  const [roles, people] = await Promise.all([
    db.role.findMany({
      orderBy: { key: "asc" },
      select: {
        id: true,
        key: true,
        label: true,
        _count: { select: { users: { where: { user: receivable } } } },
      },
    }),
    db.user.findMany({
      where: receivable,
      orderBy: { displayName: "asc" },
      select: { id: true, username: true, displayName: true },
      take: 2000,
    }),
  ]);
  return {
    roles: roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: roleName(role),
      members: role._count.users,
    })),
    people,
  };
}
