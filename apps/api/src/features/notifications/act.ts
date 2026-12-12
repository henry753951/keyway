import type { Db } from "../../lib/db.ts";
import { spendActionToken } from "./action-tokens.ts";
import { adminOnlyTopic, catalog, type Catalog } from "./catalog.ts";

/**
 * A push notification's action button (POST /api/v1/notifications/act). The one-time token
 * in the payload is the only credential — no cookies, so cross-site request forgery has
 * nothing to ride on. The server spends the token, then re-checks the recipient (still an
 * active account, still allowed the topic), and the action's own authorization re-checks the
 * subject and its state before the executor runs (which checks once more, atomically).
 */

export type ActResult =
  | { ok: true; title: string; url: string }
  | { ok: false; error: "gone" | "forbidden" | "failed"; url?: string };

export async function performAction(
  db: Db,
  input: { token: string; action: string },
  topics: Catalog = catalog,
  now = new Date(),
): Promise<ActResult> {
  const spent = await spendActionToken(db, input.token, input.action, now);
  // Unknown, used, expired and not-allowed tokens all look the same.
  if (!spent) return { ok: false, error: "gone" };
  const topic = topics.get(spent.topic);
  const declared = topic?.actions?.[input.action];
  if (!topic || !declared) return { ok: false, error: "gone" };
  const url = spent.url;
  const recipient = await db.user.findUnique({
    where: { id: spent.recipientId },
    select: {
      status: true,
      mfaRecoveryRequired: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  });
  if (
    !recipient ||
    recipient.status !== "ACTIVE" ||
    recipient.mfaRecoveryRequired ||
    (adminOnlyTopic(topic) && !recipient.roles.some((row) => row.role.key === "admin"))
  )
    return { ok: false, error: "forbidden", url };
  const context = {
    recipientId: spent.recipientId,
    subject: { type: spent.subjectType, id: spent.subjectId },
  };
  if (!(await declared.authorize(context))) return { ok: false, error: "forbidden", url };
  try {
    await declared.run(context);
  } catch {
    return { ok: false, error: "failed", url };
  }
  await db.notification.updateMany({
    where: { id: spent.notificationId, readAt: null },
    data: { readAt: now },
  });
  return { ok: true, title: declared.done, url };
}
