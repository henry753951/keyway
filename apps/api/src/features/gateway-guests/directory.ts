import type { Db } from "../../lib/db.ts";
import type { GuestDirectory } from "../app-directory/routes.ts";
import {
  LOST_ACCESS_VISIBLE_MS,
  type AppUser,
  type DirectoryRoute,
} from "../app-directory/directory.ts";
import { normalizeEmail } from "./admission.ts";
import type { GuestService } from "./service.ts";

/**
 * External people in the app directory API: guests appear with their per-app `sub`, while
 * their grant stands (and for 90 days after it ended, when the app had seen them).
 */

type GrantRow = {
  id: string;
  subject: string;
  email: string;
  status: "ACTIVE" | "REVOKED";
  expiresAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
  lastSignInAt: Date | null;
  person: { displayName: string | null } | null;
};

function guestView(route: DirectoryRoute, grant: GrantRow, now: Date): AppUser {
  const expired = Boolean(grant.expiresAt && grant.expiresAt <= now);
  const status = grant.status === "REVOKED" ? "revoked" : expired ? "expired" : "active";
  return {
    sub: grant.subject,
    kind: "external",
    email: grant.email,
    ...(grant.person?.displayName && { name: grant.person.displayName }),
    status,
    canOpen: route.externalsEnabled && status === "active",
    audiences: ["externals"],
    accessExpiresAt: grant.expiresAt?.toISOString() ?? null,
    lastSeenAt: grant.lastSignInAt?.toISOString() ?? null,
    updatedAt: (grant.revokedAt ?? grant.createdAt).toISOString(),
  };
}

const include = { person: { select: { displayName: true } } } as const;

export function guestDirectory(guests: Pick<GuestService, "available">): GuestDirectory {
  return {
    async find(db: Db, route, by) {
      if (!guests.available) return null;
      const now = new Date();
      const email = "email" in by ? normalizeEmail(by.email) : null;
      if ("email" in by && !email) return null;
      const grant = await db.externalGrant.findFirst({
        where: { routeId: route.id, ...("sub" in by ? { subject: by.sub } : { email: email! }) },
        include,
      });
      if (!grant) return null;
      const view = guestView(route, grant, now);
      if (view.canOpen) {
        await db.appSubjectLink.updateMany({
          where: { routeId: route.id, subject: grant.subject, lostAccessAt: { not: null } },
          data: { lostAccessAt: null },
        });
        return view;
      }
      // Someone who cannot open the app: only when the app has seen them, for 90 days.
      const link = await db.appSubjectLink.findUnique({
        where: { routeId_subject: { routeId: route.id, subject: grant.subject } },
      });
      if (!link) return null;
      if (link.lostAccessAt && now.getTime() - link.lostAccessAt.getTime() > LOST_ACCESS_VISIBLE_MS)
        return null;
      if (!link.lostAccessAt)
        await db.appSubjectLink.updateMany({
          where: { routeId: route.id, subject: grant.subject, lostAccessAt: null },
          data: { lostAccessAt: now },
        });
      return view;
    },
    async list(db, route, options) {
      if (!guests.available || !route.externalsEnabled) return [];
      const now = new Date();
      const rows = await db.externalGrant.findMany({
        where: {
          routeId: route.id,
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          ...(options.after ? { subject: { gt: options.after } } : {}),
          ...(options.updatedSince ? { createdAt: { gte: options.updatedSince } } : {}),
        },
        orderBy: { subject: "asc" },
        take: options.limit,
        include,
      });
      return rows.map((row) => guestView(route, row, now));
    },
  };
}
