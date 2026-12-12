import { z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { accountActive, memberAdmitted, memberRule } from "../app-routes/member-access.ts";

/**
 * Who one app may know about: the people who can open it right now, plus people it has seen
 * who lost access less than 90 days ago (so it can deprovision them). Anyone else does not
 * exist for the app. The eligibility rules are the gateway's (pure functions below).
 */

export const LOST_ACCESS_VISIBLE_MS = 90 * 86_400_000;

export const appUserSchema = z
  .object({
    sub: z.string(),
    kind: z.enum(["member", "external"]),
    preferred_username: z.string().optional(),
    email: z.string(),
    name: z.string().optional(),
    picture: z.string().optional(),
    /** Members only: the same set the identity header carries. */
    roles: z.array(z.string()).optional(),
    /** Members: active, disabled, restricted (MFA recovery). Externals: active, revoked, expired. */
    status: z.enum(["active", "disabled", "restricted", "revoked", "expired"]),
    canOpen: z.boolean(),
    audiences: z.array(z.enum(["members", "externals"])),
    /** Externals: when their access ends; null never. */
    accessExpiresAt: z.iso.datetime().nullable().optional(),
    lastSeenAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("AppUser");
export type AppUser = z.infer<typeof appUserSchema>;

export type DirectoryRoute = {
  id: string;
  name: string;
  hostnameLabel: string;
  zone: "LAB" | "INFRA" | "MEMBER";
  namespace: string;
  customHost: string | null;
  ingress: "INTERNAL" | "WAN";
  membersEnabled: boolean;
  externalsEnabled: boolean;
  memberRolesOnly: boolean;
  /** The member roles (enforced only while memberRolesOnly). */
  roles: string[];
};

export async function directoryRoute(db: Db, id: string): Promise<DirectoryRoute | null> {
  const route = await db.appRoute.findUnique({
    where: { id },
    select: {
      id: true,
      hostnameLabel: true,
      zone: true,
      namespace: true,
      customHost: true,
      ingress: true,
      membersEnabled: true,
      externalsEnabled: true,
      memberRolesOnly: true,
      application: {
        select: { name: true, roles: { select: { role: { select: { key: true } } } } },
      },
    },
  });
  if (!route) return null;
  return {
    id: route.id,
    name: route.application.name,
    hostnameLabel: route.hostnameLabel,
    zone: route.zone,
    namespace: route.namespace,
    customHost: route.customHost,
    ingress: route.ingress,
    membersEnabled: route.membersEnabled,
    externalsEnabled: route.externalsEnabled,
    memberRolesOnly: route.memberRolesOnly,
    roles: route.application.roles.map((row) => row.role.key).sort(),
  };
}

type MemberRow = {
  id: string;
  username: string;
  email: string;
  displayName: string;
  status: string;
  mfaRecoveryRequired: boolean;
  updatedAt: Date;
  roles: { role: { key: string } }[];
};
const memberSelect = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  status: true,
  mfaRecoveryRequired: true,
  updatedAt: true,
  roles: { select: { role: { select: { key: true } } } },
} as const;

/** Whether a member may open the app now: the gateway's member rule. */
export function memberCanOpen(
  route: Pick<DirectoryRoute, "membersEnabled" | "memberRolesOnly" | "roles">,
  user: Pick<MemberRow, "status" | "mfaRecoveryRequired"> & { roles: string[] },
): boolean {
  return memberAdmitted(memberRule(route, route.roles), {
    active: accountActive(user),
    roles: user.roles,
  });
}

/**
 * The members a route lets in, as a database filter: `memberAdmitted` in SQL, checked against the
 * same cases in `test/member-access.integration.ts`.
 */
export function eligibleMembersWhere(route: DirectoryRoute): Prisma.UserWhereInput | null {
  if (!route.membersEnabled) return null;
  return {
    status: "ACTIVE",
    mfaRecoveryRequired: false,
    ...(route.memberRolesOnly ? { roles: { some: { role: { key: { in: route.roles } } } } } : {}),
  };
}

export function memberView(user: MemberRow, canOpen: boolean, lastSeenAt: Date | null): AppUser {
  const roles = user.roles.map((row) => row.role.key).sort();
  return {
    sub: user.id,
    kind: "member",
    preferred_username: user.username,
    email: user.email,
    name: user.displayName,
    roles,
    status:
      user.status !== "ACTIVE" ? "disabled" : user.mfaRecoveryRequired ? "restricted" : "active",
    canOpen,
    audiences: ["members"],
    lastSeenAt: lastSeenAt?.toISOString() ?? null,
    updatedAt: user.updatedAt.toISOString(),
  };
}

/**
 * One member as the app may see them, or null (not in scope, or nobody). A member the app has
 * seen who lost access stays visible for 90 days; the first time a lookup notices, the link
 * records when.
 */
export async function findMember(
  db: Db,
  route: DirectoryRoute,
  by: { id: string } | { email: string },
  now = new Date(),
): Promise<AppUser | null> {
  const user = await db.user.findFirst({
    where: "id" in by ? { id: by.id } : { email: { equals: by.email, mode: "insensitive" } },
    select: memberSelect,
  });
  if (!user) return null;
  const roles = user.roles.map((row) => row.role.key);
  const canOpen = memberCanOpen(route, { ...user, roles });
  const link = await db.appSubjectLink.findUnique({
    where: { routeId_subject: { routeId: route.id, subject: user.id } },
  });
  if (!canOpen) {
    if (!link) return null;
    if (link.lostAccessAt && now.getTime() - link.lostAccessAt.getTime() > LOST_ACCESS_VISIBLE_MS)
      return null;
    if (!link.lostAccessAt)
      await db.appSubjectLink.update({
        where: { routeId_subject: { routeId: route.id, subject: user.id } },
        data: { lostAccessAt: now },
      });
  } else if (link?.lostAccessAt)
    await db.appSubjectLink.update({
      where: { routeId_subject: { routeId: route.id, subject: user.id } },
      data: { lostAccessAt: null },
    });
  return memberView(user, canOpen, link?.lastSeenAt ?? null);
}

/** Members who can open the app now, by id after `cursor`. */
export async function eligibleMembers(
  db: Db,
  route: DirectoryRoute,
  options: { after: string | null; limit: number; updatedSince: Date | null },
): Promise<AppUser[]> {
  const where = eligibleMembersWhere(route);
  if (!where) return [];
  const users = await db.user.findMany({
    where: {
      ...where,
      ...(options.after ? { id: { gt: options.after } } : {}),
      ...(options.updatedSince ? { updatedAt: { gte: options.updatedSince } } : {}),
    },
    orderBy: { id: "asc" },
    take: options.limit,
    select: memberSelect,
  });
  const links = await db.appSubjectLink.findMany({
    where: { routeId: route.id, subject: { in: users.map((user) => user.id) } },
    select: { subject: true, lastSeenAt: true },
  });
  const seen = new Map(links.map((link) => [link.subject, link.lastSeenAt]));
  return users.map((user) => memberView(user, true, seen.get(user.id) ?? null));
}

/** Links of people who lost access more than 90 days ago go (retention). */
export async function pruneSubjectLinks(db: Db, now = new Date()): Promise<number> {
  return (
    await db.appSubjectLink.deleteMany({
      where: { lostAccessAt: { lt: new Date(now.getTime() - LOST_ACCESS_VISIBLE_MS) } },
    })
  ).count;
}
