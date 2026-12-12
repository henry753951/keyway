import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

/** Directory visibility only; protocol login checks its separate access roles. */
export const visibleTo = (roles: string[]) => ({
  enabled: true,
  listed: true,
  directoryRoles: { some: { role: { key: { in: roles } } } },
});

/**
 * What one person's app list shows. An app that needs a NAS account (the NAS app, set up in
 * the NAS settings) appears for exactly the people with an active NAS account, whatever their
 * roles. An OIDC/SAML app linked to a route never appears on its own: the route's entry stands
 * for both.
 */
export async function directoryWhere(
  db: Db,
  user: { id: string },
  roles: string[],
): Promise<Prisma.ApplicationWhereInput> {
  const hasNas = await db.nasAccount.count({
    where: {
      userId: user.id,
      status: "ACTIVE",
      nasUid: { not: null },
      OR: [
        { tier: "MEMBER", user: { status: "ACTIVE", nasTier: "MEMBER" } },
        { tier: "ADMIN", user: { status: "ACTIVE", nasTier: "ADMIN" } },
      ],
    },
  });
  const notNas: Prisma.ApplicationWhereInput = { requiresNasAccount: false };
  const visible: Prisma.ApplicationWhereInput = hasNas
    ? {
        OR: [
          { ...visibleTo(roles), ...notNas },
          { enabled: true, listed: true, requiresNasAccount: true },
        ],
      }
    : { ...visibleTo(roles), ...notNas };
  // A route's sign-in app is part of the route's entry, whatever its own listing says.
  return { ...visible, ssoRoute: { is: null } };
}
