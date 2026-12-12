import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { commitRemoval } from "./route-changes.ts";
import { deleteApplicationRecord } from "./sso-link.ts";

/** A temporary route lives this long after its last heartbeat (the CLI beats every 30 s). */
export const TEMPORARY_LEASE_MS = 120_000;

export type LeaseKind = "TEMPORARY" | "SERVICE";

/** Columns for a new route created with `lease`. */
export function leaseColumns(
  lease: "temporary" | "service" | undefined,
  device: string | undefined,
  now = new Date(),
) {
  if (!lease) return {};
  const kind: LeaseKind = lease === "temporary" ? "TEMPORARY" : "SERVICE";
  return {
    leaseKind: kind,
    leaseExpiresAt: kind === "TEMPORARY" ? new Date(now.getTime() + TEMPORARY_LEASE_MS) : null,
    lastSeenAt: now,
    leaseDevice: device ?? null,
  };
}

/**
 * Why a route id that no longer exists is gone, for a heartbeat: answered only to an
 * administrator or someone who still holds the ownership recorded at deletion.
 */
export async function goneReason(
  db: Db,
  routeId: string,
  viewer: { userId: string; isAdmin: boolean },
): Promise<"deleted" | "lease_expired" | null> {
  const event = await db.auditEvent.findFirst({
    where: {
      targetType: "app_route",
      targetId: routeId,
      action: { in: ["app_route.delete", "app_route.lease_expired"] },
    },
    orderBy: { createdAt: "desc" },
    select: { action: true, detail: true },
  });
  if (!event) return null;
  const detail = event.detail as { ownerId?: unknown; ownerRoleId?: unknown } | null;
  if (!viewer.isAdmin && detail?.ownerId !== viewer.userId) {
    // Match the immutable role ID, never a recycled name.
    if (typeof detail?.ownerRoleId !== "string") return null;
    const held = await db.userRole.findUnique({
      where: { userId_roleId: { userId: viewer.userId, roleId: detail.ownerRoleId } },
      select: { roleId: true },
    });
    if (!held) return null;
  }
  return event.action === "app_route.lease_expired" ? "lease_expired" : "deleted";
}

/**
 * Deletes temporary routes whose lease ran out, each in its own transaction that also compiles
 * the gateway configuration without it. Returns their ids.
 */
export async function deleteExpiredLeases(
  db: Db,
  config: Config,
  now = new Date(),
): Promise<string[]> {
  const expired = await db.appRoute.findMany({
    where: { leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
    select: { id: true },
    orderBy: [{ leaseExpiresAt: "asc" }, { id: "asc" }],
    take: 100,
  });
  const removed: string[] = [];
  for (const { id } of expired) {
    const { result: done } = await commitRemoval(db, config, null, async (tx) => {
      // Rechecked inside the transaction: a heartbeat may have extended it meanwhile.
      const route = await tx.appRoute.findFirst({
        where: { id, leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
        include: { application: true },
      });
      if (!route) return false;
      // Recheck in the DELETE itself as a heartbeat may have committed since the read.
      const deleted = await tx.appRoute.deleteMany({
        where: { id, leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
      });
      if (!deleted.count) return false;
      await deleteApplicationRecord(tx, route.application);
      await tx.auditEvent.create({
        data: {
          action: "app_route.lease_expired",
          targetType: "app_route",
          targetId: id,
          outcome: "success",
          detail: {
            hostname: route.hostnameLabel,
            ownerId: route.application.ownerId,
            ownerRoleId: route.application.ownerRoleId,
            lease: "TEMPORARY",
            device: route.leaseDevice,
            lastSeenAt: route.lastSeenAt?.toISOString() ?? null,
          },
        },
      });
      return true;
    });
    if (done) removed.push(id);
  }
  return removed;
}
