import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { deploymentClient } from "../application-sso/settings.ts";

/** An application may be managed by a person or a role. Unassigned and deployment-owned
 * applications remain administrator-only. Access and directory visibility are separate. */
export type AppActor = { user: { id: string }; roles: readonly string[] };
type AppOwnership = {
  ownerId: string | null;
  /** Include zone on both sides for loaded apps outside the ownership query. */
  appRoute?: { zone?: string; id?: string } | null;
  ssoRoute?: { zone?: string; applicationId?: string } | null;
  /** The owning role, when the caller loaded it (`ownerRoleKey` include); absent fails closed. */
  ownerRole?: { key: string } | null;
};
type AppIdentity = AppOwnership & { slug: string; oidcClientId: string | null };

/** Include this wherever `ownsApp` or `canManageApp` is asked about a loaded app. */
export const ownerRoleKey = { select: { key: true } } as const;

/** The role that allows all administrators to own an app together. */
export const LAB_OWNER_ROLE = "admin";

/** The caller resolves people as active accounts before checking their roles. */
export function infraOwnerAllowed(
  owner: { roles: readonly string[] } | { roleKey: string } | null,
): boolean {
  return (
    owner === null ||
    ("roleKey" in owner ? owner.roleKey === LAB_OWNER_ROLE : owner.roles.includes(LAB_OWNER_ROLE))
  );
}

/**
 * Whether the app is the person's own: they are its owner, or hold its owning role. The one
 * definition of 我的應用; `ownedAppsWhere` is the same rule as a query.
 */
export function ownsApp(auth: AppActor, app: AppOwnership): boolean {
  if (!hasAdminRole(auth) && (app.appRoute?.zone === "INFRA" || app.ssoRoute?.zone === "INFRA"))
    return false;
  const role = app.ownerRole?.key;
  return (
    app.ownerId === auth.user.id ||
    Boolean(
      role && (role === LAB_OWNER_ROLE || role.startsWith("team:")) && auth.roles.includes(role),
    )
  );
}

/** `ownsApp` as a query. */
export function ownedAppsWhere(auth: AppActor): Prisma.ApplicationWhereInput {
  const keys = auth.roles.filter((key) => key === LAB_OWNER_ROLE || key.startsWith("team:"));
  const owned = keys.length
    ? { OR: [{ ownerId: auth.user.id }, { ownerRole: { key: { in: keys } } }] }
    : { ownerId: auth.user.id };
  // A demotion immediately ends management of both records, even before reassignment.
  return hasAdminRole(auth)
    ? owned
    : {
        ...owned,
        NOT: [{ appRoute: { is: { zone: "INFRA" } } }, { ssoRoute: { is: { zone: "INFRA" } } }],
      };
}

/**
 * 我的應用 as entries: the apps one owns, a route's sign-in app folded into the route (it has
 * the same owner, so it is never one's own without its route).
 */
export function myAppsWhere(auth: AppActor): Prisma.ApplicationWhereInput {
  return { ...ownedAppsWhere(auth), ssoRoute: { is: null } };
}

/** Members and administrators may use the application management pages. */
export function canUseLabServices(auth: AppActor | null): auth is AppActor {
  return Boolean(auth && (hasAdminRole(auth) || auth.roles.includes("member")));
}

/**
 * Slugs and OIDC clients whose credentials or special claims come from deployment settings.
 * Creating or managing these would hand a member a first-party client, so only admins may.
 */
export function isReservedApp(
  config: Config,
  app: Pick<AppIdentity, "slug" | "oidcClientId">,
): boolean {
  if (app.slug === "nas" || app.slug === "keyway") return true;
  if (!app.oidcClientId) return false;
  return (
    app.oidcClientId === config.NAS_OIDC_CLIENT_ID ||
    Boolean(deploymentClient(config, app.oidcClientId))
  );
}

export function canManageApp(config: Config, auth: AppActor, app: AppIdentity): boolean {
  if (hasAdminRole(auth)) return true;
  // Losing the member role also ends managing the apps one owns.
  return canUseLabServices(auth) && ownsApp(auth, app) && !isReservedApp(config, app);
}

/** Who should own the app next: a person or a role. */
export type OwnerInput = { personId: string } | { roleId: string };

/**
 * What the next owner turned out to be: a person's state and roles, a role's key and whether
 * it is a team role, or null when no such account or role exists.
 */
export type NextOwner =
  | { kind: "person"; status: string; roles: readonly string[] }
  | { kind: "role"; key: string; team: boolean }
  | null;

export type OwnerChangeError =
  | "infra_owner_admin_only"
  | "unknown_owner"
  | "owner_not_member"
  | "role_not_held";

/** Same owner: the same person, or the same role (both null for administrator-only apps). */
export function sameOwner(
  a: { ownerId: string | null; ownerRoleId: string | null },
  b: { ownerId: string | null; ownerRoleId: string | null },
): boolean {
  return a.ownerId === b.ownerId && a.ownerRoleId === b.ownerRoleId;
}

/** The app and the app its route pairs with (route app, sign-in app), in id order. */
async function pairIds(tx: Prisma.TransactionClient, appId: string): Promise<string[]> {
  const route = await tx.appRoute.findFirst({
    where: { OR: [{ applicationId: appId }, { ssoApplicationId: appId }] },
    select: { applicationId: true, ssoApplicationId: true },
  });
  const ids = new Set([appId, route?.applicationId, route?.ssoApplicationId]);
  return [...ids].filter((id): id is string => Boolean(id)).sort();
}

/** Row locks on these apps, taken in id order (every owner change and link uses this order). */
export async function lockApplications(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  const sorted = [...new Set(ids)].sort();
  await tx.$queryRaw`SELECT "id" FROM "Application" WHERE "id" = ANY(${sorted}::uuid[]) ORDER BY "id" FOR UPDATE`;
}

/**
 * Locks an app and its route pair before writing either owner, in id order, so two hand-offs
 * (or a hand-off and a link) of one pair cannot deadlock or lose an update. The pair is read
 * again under the lock; if a link or unlink changed it meanwhile, it is locked again. Returns
 * the locked ids.
 */
export async function lockAppOwnerPair(
  tx: Prisma.TransactionClient,
  appId: string,
): Promise<string[]> {
  let ids = await pairIds(tx, appId);
  for (let attempt = 0; attempt < 3; attempt++) {
    await lockApplications(tx, ids);
    const again = await pairIds(tx, appId);
    if (again.join() === ids.join()) return ids;
    ids = again;
  }
  throw new Error("app owner pair kept changing while it was locked");
}

/**
 * Handing an app on: administrators may give it to anyone, to any team role or to the admin
 * role. Its owner (the person, or anyone holding the owning role) may give it to
 * another active member (or administrator), or to a team role they hold themselves. The caller
 * has already checked that the person may manage the app. Returns the error code, or null when the change is allowed.
 */
export function ownerChangeError(
  auth: AppActor,
  next: NextOwner,
  infra = false,
): OwnerChangeError | null {
  if (!next) return "unknown_owner";
  if (infra) {
    const eligible =
      next.kind === "person"
        ? next.status === "ACTIVE" && infraOwnerAllowed(next)
        : infraOwnerAllowed({ roleKey: next.key });
    return hasAdminRole(auth) && eligible ? null : "infra_owner_admin_only";
  }
  if (next.kind === "role" && !next.team && next.key !== LAB_OWNER_ROLE) return "unknown_owner";
  if (hasAdminRole(auth)) return null;
  if (next.kind === "role")
    return next.team && auth.roles.includes(next.key) ? null : "role_not_held";
  const canOwn = next.roles.includes("admin") || next.roles.includes("member");
  return next.status === "ACTIVE" && canOwn ? null : "owner_not_member";
}

/** Database columns for an owner choice: exactly one of the two. */
export function ownerColumns(owner: OwnerInput) {
  return "personId" in owner
    ? { ownerId: owner.personId, ownerRoleId: null }
    : { ownerId: null, ownerRoleId: owner.roleId };
}

/* A newly created app belongs to its creator. */
export function newAppOwner(creatorId: string): Pick<Prisma.ApplicationCreateInput, "owner"> {
  return { owner: { connect: { id: creatorId } } };
}

/** Who can be offered as the next owner: active people who can use application management. */
export function ownerCandidatesWhere(query?: string): Prisma.UserWhereInput {
  return {
    status: "ACTIVE",
    kind: "PERSON",
    roles: { some: { role: { key: { in: ["member", "admin"] } } } },
    ...(query
      ? {
          OR: [
            { displayName: { contains: query, mode: "insensitive" } },
            { username: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

/** The apps a person may manage: all of them for administrators, else their own. */
export function manageableAppsWhere(
  auth: AppActor,
  options: { mine?: boolean } = {},
): Prisma.ApplicationWhereInput {
  return hasAdminRole(auth) && !options.mine ? {} : ownedAppsWhere(auth);
}

/** Roles one may hand an app to: the admin role and every team role for administrators, else the team roles held. */
export function ownerRoleCandidatesWhere(auth: AppActor, query?: string): Prisma.RoleWhereInput {
  return {
    ...(hasAdminRole(auth)
      ? { OR: [{ team: true }, { key: LAB_OWNER_ROLE }] }
      : { team: true, key: { in: [...auth.roles] } }),
    ...(query ? { label: { contains: query, mode: "insensitive" } } : {}),
  };
}

/**
 * The app with this id when the person may manage it; null otherwise (answer 404 either way,
 * so a member cannot tell other apps exist).
 */
export async function requireAppAccess<T extends Prisma.ApplicationInclude>(
  db: Db | Prisma.TransactionClient,
  config: Config,
  auth: AppActor,
  id: string,
  include?: T,
): Promise<Prisma.ApplicationGetPayload<{ include: T }> | null> {
  const record = (await db.application.findFirst({
    where: { id, ...manageableAppsWhere(auth) },
    include: { ownerRole: ownerRoleKey, ...include },
  })) as
    | (Prisma.ApplicationGetPayload<{ include: T }> & { ownerRole: { key: string } | null })
    | null;
  return record && canManageApp(config, auth, record) ? record : null;
}

/** An owner choice as audit detail records it. */
export function ownerDetail(owner: OwnerInput) {
  return "personId" in owner
    ? { kind: "person" as const, id: owner.personId }
    : { kind: "role" as const, id: owner.roleId };
}

/** Active people holding a role: who hears about the apps it owns. */
export async function roleHolders(
  db: Db | Prisma.TransactionClient,
  roleId: string,
): Promise<string[]> {
  const rows = await db.user.findMany({
    where: { status: "ACTIVE", kind: "PERSON", roles: { some: { roleId } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((row) => row.id);
}
