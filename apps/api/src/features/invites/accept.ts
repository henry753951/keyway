import type { Context } from "hono";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { clientInfo } from "../../lib/device.ts";
import { providerEnum, type ProviderKey, type ProviderProfile } from "../auth/oauth.ts";
import { prepareSignIn, type SignIn } from "../auth/sign-in.ts";
import { linkedAccountChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { consumeInvite } from "./invites.ts";

class InviteGone extends Error {}

/**
 * The OAuth callback of an invite: binds the provider account to the invited account, uses up
 * the link, activates the account and signs in. The provider account must not belong to
 * anyone else, and the invited account must not have this provider linked already.
 */
export async function acceptInviteWithIdentity(
  db: Db,
  config: Config,
  c: Context,
  input: {
    inviteId: string | null;
    userId: string | null;
    provider: ProviderKey;
    profile: ProviderProfile;
  },
): Promise<{ kind: "ok"; signIn: SignIn } | { kind: "error"; error: string }> {
  const { inviteId, userId } = input;
  if (!inviteId || !userId) return { kind: "error", error: "invite" };
  try {
    const signIn = await db.$transaction(async (tx) => {
      if (!(await consumeInvite(tx, { inviteId, userId, method: input.provider })))
        throw new InviteGone();
      const identity = await tx.externalIdentity.create({
        data: {
          userId,
          provider: providerEnum[input.provider],
          providerUserId: input.profile.id,
          username: input.profile.username,
          lastUsedAt: new Date(),
        },
        select: { id: true },
      });
      await tx.auditEvent.create({
        data: {
          actorId: userId,
          action: "identity.link",
          targetType: "identity",
          targetId: `${input.provider}:${input.profile.id}`,
          outcome: "success",
        },
      });
      await notify(tx, linkedAccountChanged, {
        recipients: [userId],
        subject: { type: "identity", id: identity.id },
        data: { provider: input.provider, change: "linked" },
        dedupeKey: `security.linked_account_changed:linked:${identity.id}`,
      });
      return prepareSignIn(tx, {
        userId,
        method: providerEnum[input.provider],
        meta: clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
      });
    });
    return { kind: "ok", signIn };
  } catch (error) {
    if (error instanceof InviteGone) return { kind: "error", error: "invite" };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return { kind: "error", error: "identity_taken" };
    throw error;
  }
}
