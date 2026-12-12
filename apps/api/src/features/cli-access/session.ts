import type { Adapter, AdapterPayload } from "oidc-provider";
import type { Db } from "../../lib/db.ts";
import { isActiveSession, sessionDigest, sessionToken } from "../../lib/security.ts";
import { CLI_SESSION_SECONDS, cliSessionLabel } from "./client.ts";

type AuthMethod = Parameters<Db["session"]["create"]>[0]["data"]["authMethod"];
type ApprovingSession = {
  id: string;
  userId: string;
  authMethod: AuthMethod;
  verifiedAt: Date;
};
export type CliDevice = {
  name: string | null;
  ipAddress: string | null;
  flow: "browser" | "device";
};

/** How long an approval waits for the CLI to redeem its code before it lapses. */
export const CLI_PENDING_SECONDS = 600;

/**
 * What 核准 records until the CLI redeems its code: who approved (and from which browser
 * session), and the device. Stored as the grant's binding; it carries no `sessionId`, so no
 * token of the grant is accepted anywhere while it is pending.
 */
export type PendingCliApproval = {
  approvedBy: string;
  userId: string;
  authMethod: AuthMethod;
  verifiedAt: string;
  device: CliDevice;
};

export function pendingBinding(grantId: string, approving: ApprovingSession, device: CliDevice) {
  const pending: PendingCliApproval = {
    approvedBy: approving.id,
    userId: approving.userId,
    authMethod: approving.authMethod,
    verifiedAt: approving.verifiedAt.toISOString(),
    device,
  };
  return { grantId, cli: true, pending };
}

function readPending(binding: AdapterPayload | undefined | void): PendingCliApproval | null {
  if (binding?.cli !== true || typeof binding.sessionId === "string") return null;
  const pending = binding.pending as Partial<PendingCliApproval> | undefined;
  if (
    typeof pending?.approvedBy !== "string" ||
    typeof pending.userId !== "string" ||
    typeof pending.authMethod !== "string" ||
    typeof pending.verifiedAt !== "string" ||
    !pending.device
  )
    return null;
  return pending as PendingCliApproval;
}

/** A pending approval of this person whose approving browser session is still active. */
export async function pendingApproval(
  db: Db,
  binding: AdapterPayload | undefined | void,
  accountId: string,
): Promise<PendingCliApproval | null> {
  const pending = readPending(binding);
  if (!pending || pending.userId !== accountId) return null;
  const approving = await db.session.findUnique({
    where: { id: pending.approvedBy },
    select: {
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return isActiveSession(approving) && approving.userId === accountId ? pending : null;
}

export async function activateCliGrant(
  db: Db,
  bindings: Pick<Adapter, "find" | "upsert">,
  grantId: string,
  accountId: string,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  if (binding?.cli === true && typeof binding.sessionId === "string") return true;
  const pending = await pendingApproval(db, binding, accountId);
  if (!pending) return false;
  const sessionId = await createCliSession(
    db,
    {
      id: pending.approvedBy,
      userId: pending.userId,
      authMethod: pending.authMethod,
      verifiedAt: new Date(pending.verifiedAt),
    },
    pending.device,
    grantId,
  );
  await bindings.upsert(grantId, { grantId, sessionId, cli: true }, CLI_SESSION_SECONDS);
  return true;
}

/**
 * A separate central session for one CLI sign-in. It is listed under 登入裝置 like any other
 * session, so revoking it (or disabling the account, or signing out everywhere) ends the CLI's
 * tokens, while signing the approving browser out does not. Its raw token is never revealed:
 * nothing can present it as a cookie.
 */
export async function createCliSession(
  db: Db,
  approving: ApprovingSession,
  device: CliDevice,
  grantId: string,
): Promise<string> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const created = await tx.session.create({
      data: {
        userId: approving.userId,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: approving.authMethod,
        // Preserve freshness. Browser-only step-up operations still require the original browser.
        verifiedAt: approving.verifiedAt,
        expiresAt: new Date(now.getTime() + CLI_SESSION_SECONDS * 1000),
        userAgent: cliSessionLabel(device.name),
        // CLI sessions can never approve another sign-in.
        acceptsSignInRequests: false,
        ipAddress: device.ipAddress?.slice(0, 64) ?? null,
      },
      select: { id: true },
    });
    await tx.cliSession.create({
      data: {
        sessionId: created.id,
        userId: approving.userId,
        grantId,
        deviceLabel: device.name?.slice(0, 120) ?? null,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: approving.userId,
        action: "cli.authorize",
        targetType: "session",
        targetId: created.id,
        outcome: "success",
        detail: {
          flow: device.flow,
          approvedBy: approving.id,
        },
      },
    });
    return created.id;
  });
}
