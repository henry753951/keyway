import type { Db } from "../../lib/db.ts";
import { providerEnum, type ProviderKey } from "../auth/oauth.ts";
import { dropUnopenableNasVault } from "../nas/vault.ts";
import { linkedAccountChanged, passkeyRemoved } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

type Method = { kind: "passkey"; id: string } | { kind: "identity"; provider: ProviderKey };

/**
 * Keep at least one configured sign-in method (Passkey or linked account), including concurrent
 * removals. When mail is configured, an email code to the account's own address also signs in,
 * so the last Passkey or linked account may go.
 */
export async function removeSignInMethod(
  db: Db,
  userId: string,
  method: Method,
  enabledProviders: ProviderKey[],
  emailSignIn: boolean,
  /** The sign-in that removes it: its own device gets no push about it. */
  sessionId?: string,
): Promise<"removed" | "not_found" | "last_sign_in_method"> {
  return db.$transaction(async (tx) => {
    // Both removal routes lock the same account before reading credentials; counts see prior commits.
    const [user] = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status"::text AS "status" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE
    `;
    if (!user || user.status !== "ACTIVE") return "not_found";
    const credential =
      method.kind === "passkey"
        ? await tx.passkeyCredential.findFirst({ where: { id: method.id, userId } })
        : await tx.externalIdentity.findUnique({
            where: { userId_provider: { userId, provider: providerEnum[method.provider] } },
          });
    if (!credential) return "not_found";
    if (!emailSignIn && (method.kind === "passkey" || enabledProviders.includes(method.provider))) {
      const passkeys = await tx.passkeyCredential.count({
        where: { userId, ...(method.kind === "passkey" ? { id: { not: credential.id } } : {}) },
      });
      const identities = await tx.externalIdentity.count({
        where: {
          userId,
          provider: { in: enabledProviders.map((key) => providerEnum[key]) },
          ...(method.kind === "identity" ? { id: { not: credential.id } } : {}),
        },
      });
      if (passkeys + identities === 0) return "last_sign_in_method";
    }
    const isPasskey = method.kind === "passkey";
    if (isPasskey) {
      // Its wrap of the NAS password goes with it; a copy nothing can open goes too.
      await tx.passkeyCredential.delete({ where: { id: credential.id } });
      await dropUnopenableNasVault(tx, userId);
    } else await tx.externalIdentity.delete({ where: { id: credential.id } });
    await tx.auditEvent.create({
      data: {
        actorId: userId,
        action: isPasskey ? "passkey.revoke" : "identity.unlink",
        targetType: isPasskey ? "passkey" : "identity",
        targetId:
          method.kind === "identity" && "providerUserId" in credential
            ? `${method.provider}:${credential.providerUserId}`
            : credential.id,
        outcome: "success",
      },
    });
    if (method.kind === "passkey")
      await notify(tx, passkeyRemoved, {
        recipients: [userId],
        subject: { type: "passkey", id: credential.id },
        data: { name: "nickname" in credential ? credential.nickname : null },
        dedupeKey: `security.passkey_removed:${credential.id}`,
        originSessions: [sessionId],
      });
    else
      await notify(tx, linkedAccountChanged, {
        recipients: [userId],
        subject: { type: "identity", id: credential.id },
        data: { provider: method.provider, change: "unlinked" },
        dedupeKey: `security.linked_account_changed:unlinked:${credential.id}`,
        originSessions: [sessionId],
      });
    return "removed";
  });
}
