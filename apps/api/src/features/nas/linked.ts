import { createHash } from "node:crypto";
import type { NasAccount } from "../../generated/prisma/client.ts";
import { dsmRequest, dsmUser, NasError, type NasConfig, type DsmSession } from "./dsm.ts";

export function linkedFingerprint(
  config: NasConfig,
  userId: string,
  identity: { uid: number; name: string; description: string },
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "existing-nas-v1",
        config.NAS_API_ORIGIN,
        userId,
        identity.uid,
        identity.name,
        identity.description,
      ]),
    )
    .digest("hex");
}

export async function readLinkedIdentity(config: NasConfig, sid: DsmSession, account: NasAccount) {
  const name = account.username;
  const remote = await dsmUser(config, sid, name);
  if (
    remote.name !== name ||
    remote.uid !== account.nasUid ||
    !remote.description.trim() ||
    name.toLowerCase() === config.NAS_API_USERNAME?.toLowerCase() ||
    linkedFingerprint(config, account.userId, remote) !== account.linkedFingerprint
  )
    throw new NasError("nas_account_not_owned");
  return remote;
}

// Automatic reconciliation can only update email or expire the original identity.
export async function reconcileLinked(
  config: NasConfig,
  sid: DsmSession,
  account: NasAccount,
  enabled: boolean,
  email: string,
) {
  const name = account.username;
  const original = await readLinkedIdentity(config, sid, account);
  if (enabled && original.expired !== "normal") throw new NasError("nas_linked_disabled");
  if (enabled && original.email === undefined) throw new NasError("nas_invalid_response");
  if (enabled ? original.email === email : original.expired === "now") return;
  await dsmRequest(
    config,
    "SYNO.Core.User",
    "set",
    enabled ? { name, email, notify_by_email: false } : { name, expired: "now" },
    sid,
  );
  const verified = await readLinkedIdentity(config, sid, account);
  if (
    enabled ? verified.expired !== "normal" || verified.email !== email : verified.expired !== "now"
  )
    throw new NasError("nas_state_verification_failed");
}
