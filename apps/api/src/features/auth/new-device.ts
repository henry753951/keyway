import type { AuthMethod, Prisma } from "../../generated/prisma/client.ts";
import { deviceLabel } from "../../lib/device.ts";
import { newSignIn } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

/** Earlier sign-ins compared; ended ones stay in the database for the 30-day history. */
const COMPARED_SESSIONS = 100;

/**
 * A security notice when an account signs in from a device (browser and system) none of its
 * sign-ins of the last 30 days used. The very first sign-in of an account is not announced:
 * there is nothing to compare it with, and the person is completing activation.
 */
export async function noticeNewDevice(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    sessionId: string;
    method: AuthMethod;
    userAgent: string | null;
    ipAddress: string | null;
    approvedFrom?: string | undefined;
  },
): Promise<boolean> {
  if (input.method === "AUTOMATION_KEY") return false;
  const earlier = input.approvedFrom
    ? []
    : await tx.session.findMany({
        where: { userId: input.userId, id: { not: input.sessionId } },
        orderBy: { createdAt: "desc" },
        take: COMPARED_SESSIONS,
        select: { userAgent: true },
      });
  if (!input.approvedFrom && !earlier.length) return false;
  const device = deviceLabel(input.userAgent);
  if (earlier.some((session) => deviceLabel(session.userAgent) === device)) return false;
  await notify(tx, newSignIn, {
    recipients: [input.userId],
    subject: { type: "session", id: input.sessionId },
    data: {
      device: device.slice(0, 120) || "未知裝置",
      method: input.method,
      ipAddress: input.ipAddress,
      at: new Date().toISOString(),
    },
    dedupeKey: `security.new_sign_in:${input.sessionId}`,
    // The new sign-in is not pushed (once it registers for push).
    originSessions: [input.sessionId, input.approvedFrom],
  });
  return true;
}
