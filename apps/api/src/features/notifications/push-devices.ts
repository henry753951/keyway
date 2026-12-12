import { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { isPushEndpoint, type PushSender } from "./web-push.ts";

/** A person's push devices: register, rename, remove, and send a test push. */

export const MAX_DEVICES = 10;

/** Single line, no control characters, at most 100 characters. */
export const cleanLabel = (label: string) =>
  label
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, 100);

/**
 * Registers this browser for push. An endpoint belongs to the account that registered it;
 * another account presenting the same endpoint is refused rather than taking it over.
 */
export async function registerPushSubscription(
  db: Db,
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string; label: string; sessionId?: string },
): Promise<{ id: string } | "invalid" | "taken" | "too_many"> {
  if (
    input.endpoint.length > 2000 ||
    !isPushEndpoint(input.endpoint) ||
    !/^[A-Za-z0-9_-]{80,120}$/.test(input.p256dh) ||
    !/^[A-Za-z0-9_-]{16,40}$/.test(input.auth)
  )
    return "invalid";
  const label = cleanLabel(input.label) || "瀏覽器";
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.pushSubscription.findUnique({
        where: { endpoint: input.endpoint },
        select: { id: true, userId: true },
      });
      if (existing && existing.userId !== userId) return "taken" as const;
      if (existing) {
        await tx.pushSubscription.update({
          where: { id: existing.id },
          data: {
            p256dh: input.p256dh,
            auth: input.auth,
            failures: 0,
            ...(input.sessionId && { sessionId: input.sessionId }),
          },
        });
        return { id: existing.id };
      }
      if ((await tx.pushSubscription.count({ where: { userId } })) >= MAX_DEVICES)
        return "too_many" as const;
      const created = await tx.pushSubscription.create({
        data: {
          userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          label,
          sessionId: input.sessionId ?? null,
        },
        select: { id: true },
      });
      return created;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "taken";
    throw error;
  }
}

export async function renamePushSubscription(
  db: Db,
  userId: string,
  id: string,
  label: string,
): Promise<boolean> {
  const clean = cleanLabel(label);
  if (!clean) return false;
  const changed = await db.pushSubscription.updateMany({
    where: { id, userId },
    data: { label: clean },
  });
  return changed.count === 1;
}

export async function removePushSubscription(db: Db, userId: string, id: string) {
  const removed = await db.pushSubscription.deleteMany({ where: { id, userId } });
  return removed.count === 1;
}

/**
 * A browser that signs out (or whose device is revoked) stops getting the account's pushes: the
 * subscriptions its sign-ins registered are forgotten. The browser keeps its own; signing in
 * again registers it anew. Otherwise a shared computer would keep showing the last person's
 * notifications, and the next person could not register it (an endpoint belongs to one account).
 */
export async function forgetPushDevices(
  tx: Pick<Prisma.TransactionClient, "pushSubscription">,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length)
    await tx.pushSubscription.deleteMany({ where: { sessionId: { in: [...sessionIds] } } });
}

/** Sends a test push to one of the viewer's own devices right away (not queued). */
export async function sendTestPush(
  db: Db,
  userId: string,
  id: string,
  sendPush: PushSender,
  enabled: boolean,
): Promise<"sent" | "not_found" | "unavailable"> {
  const device = await db.pushSubscription.findFirst({ where: { id, userId } });
  if (!device) return "not_found";
  if (!enabled) return "unavailable";
  const result = await sendPush(device, {
    title: "測試通知",
    body: `${device.label} 可以收到 Keyway 的推播。`,
    url: "/account/notifications",
    tag: `test:${device.id}`,
  });
  if (result === "gone") {
    await db.pushSubscription.deleteMany({ where: { id: device.id } });
    return "not_found";
  }
  await db.pushSubscription.update({
    where: { id: device.id },
    data:
      result === "sent"
        ? { lastSuccessAt: new Date(), failures: 0 }
        : { failures: { increment: 1 } },
  });
  return result === "sent" ? "sent" : "unavailable";
}
