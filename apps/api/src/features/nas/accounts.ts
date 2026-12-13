import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { NasAccount } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import {
  dsmRequest,
  dsmUser,
  dsmUserSchema,
  NasError,
  passwordStrength,
  type DsmSession,
} from "./dsm.ts";
import { readLinkedIdentity } from "./linked.ts";
import { nasPasswordValue } from "./contracts.ts";

type NasTierKey = "MEMBER" | "ADMIN";

/** The only DSM groups Keyway changes (NAS_MEMBER_GROUP, NAS_ADMIN_GROUP). */
export const nasGroups = (config: Config): Record<NasTierKey, string> => ({
  MEMBER: config.NAS_MEMBER_GROUP,
  ADMIN: config.NAS_ADMIN_GROUP,
});
/** Every NAS user is a member; admins are also in the admin group. */
export const nasTierGroups = (config: Config): Record<NasTierKey, readonly string[]> => ({
  MEMBER: [config.NAS_MEMBER_GROUP],
  ADMIN: [config.NAS_MEMBER_GROUP, config.NAS_ADMIN_GROUP],
});

/**
 * `<prefix><name>_<8 hex>`. The prefix ends in '_' or '-' and the name has neither, so a stored
 * name gives back the prefix it was created with even after NAS_ACCOUNT_PREFIX changes.
 */
const nasUsernameShape = /^([a-z][a-z0-9]{0,14}[_-])[a-z0-9]{1,17}_([a-f0-9]{8})$/;
const nasUsernameParts = (name: string) => {
  const match = nasUsernameShape.exec(name);
  return match ? { prefix: match[1]!, suffix: match[2]! } : undefined;
};
/** A renamed or recovered name must keep the stored account's prefix and suffix. */
function sameNasSeries(stored: string, candidate: string): boolean {
  const a = nasUsernameParts(stored);
  const b = nasUsernameParts(candidate);
  return a !== undefined && b !== undefined && a.prefix === b.prefix && a.suffix === b.suffix;
}

export const nasMarker = (config: Config, userId: string) =>
  `Keyway ${new URL(config.PUBLIC_ORIGIN).host}:${userId}`;
export function nasUsername(
  config: Config,
  userId: string,
  username: string,
  existing?: string,
): string {
  const suffix =
    existing?.match(/_([a-f0-9]{8})$/)?.[1] ??
    createHash("sha256").update(`${config.PUBLIC_ORIGIN}\0${userId}`).digest("hex").slice(0, 8);
  // An existing account keeps the prefix it was created with; only new accounts use the setting.
  const prefix = (existing && nasUsernameParts(existing)?.prefix) ?? config.NAS_ACCOUNT_PREFIX;
  return `${prefix}${
    username
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 17) || "user"
  }_${suffix}`;
}
export function assertOwnership(
  config: Config,
  account: NasAccount,
  remote: { uid: number; name: string; description: string },
): void {
  if (
    !nasUsernameShape.test(account.username) ||
    remote.name !== account.username ||
    remote.description !== nasMarker(config, account.userId) ||
    (account.nasUid !== null && account.nasUid !== remote.uid)
  )
    throw new NasError("nas_account_not_owned");
}

/** Re-find an interrupted rename by immutable ownership, never by a username prefix alone. */
export async function recoverNasAccount(config: Config, sid: DsmSession, account: NasAccount) {
  let remote;
  try {
    remote = await dsmUser(config, sid, account.username);
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106") throw error;
    // The installed DSM UI uses User.list v1 with offset/limit and additional uid/description.
    // shortcut: stop above 1,000 local users; add bounded pagination for larger directories.
    const limit = 1000;
    const listed = z
      .object({
        total: z.number().int().nonnegative(),
        users: z.array(dsmUserSchema.pick({ name: true, uid: true, description: true })).max(limit),
      })
      .parse(
        await dsmRequest(
          config,
          "SYNO.Core.User",
          "list",
          {
            type: "local",
            offset: 0,
            limit,
            additional: ["uid", "description"],
          },
          sid,
        ),
      );
    if (listed.total > limit || listed.users.length !== listed.total)
      throw new NasError("nas_account_recovery_incomplete");
    const owned = listed.users.filter((candidate) => {
      try {
        assertOwnership(config, { ...account, username: candidate.name }, candidate);
        return true;
      } catch {
        return false;
      }
    });
    if (owned.length === 0 && account.nasUid === null) return account;
    if (owned.length !== 1) throw new NasError("nas_account_not_owned");
    const candidate = owned[0]!;
    if (!sameNasSeries(account.username, candidate.name))
      throw new NasError("nas_account_not_owned");
    account = { ...account, username: candidate.name };
    remote = await dsmUser(config, sid, account.username);
    if (remote.uid !== candidate.uid || remote.description !== candidate.description)
      throw new NasError("nas_account_not_owned");
  }
  // A null UID accepts only the exact current marker; assertOwnership excludes legacy adoption.
  assertOwnership(config, account, remote);
  return { ...account, nasUid: remote.uid };
}

/** Recover a lost rename response only by the recorded UID and full ownership marker. */
export async function renameNasAccount(
  config: Config,
  sid: DsmSession,
  account: NasAccount,
  username: string,
) {
  if (username === account.username) return account;
  if (account.nasUid === null || !sameNasSeries(account.username, username))
    throw new NasError("nas_account_not_owned");
  let remote;
  try {
    remote = await dsmUser(config, sid, account.username);
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106") throw error;
    const renamed = { ...account, username };
    assertOwnership(config, renamed, await dsmUser(config, sid, username));
    return renamed;
  }
  assertOwnership(config, account, remote);
  let occupied = false;
  try {
    await dsmUser(config, sid, username);
    occupied = true;
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106") throw error;
  }
  if (occupied) throw new NasError("nas_username_exists");
  await dsmRequest(
    config,
    "SYNO.Core.User",
    "set",
    { name: account.username, expired: "now" },
    sid,
  );
  await dsmRequest(
    config,
    "SYNO.Core.User",
    "set",
    { name: account.username, new_name: username },
    sid,
  );
  const renamed = { ...account, username };
  assertOwnership(config, renamed, await dsmUser(config, sid, username));
  return renamed;
}
export function acceptablePassword(
  password: string,
  identity: string[],
  strength: { score: number; entropy: number },
): boolean {
  const normalized = password.normalize("NFKC").toLowerCase();
  return (
    nasPasswordValue.safeParse(password).success &&
    strength.score === 4 &&
    strength.entropy >= 60 &&
    !identity
      .flatMap((value) =>
        value
          .normalize("NFKC")
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u),
      )
      .some((part) => part.length >= 3 && normalized.includes(part))
  );
}
export const accountView = (account: NasAccount) => ({
  userId: account.userId,
  linked: account.linkedFingerprint != null,
  nasUid: account.nasUid,
  username: account.username,
  tier: account.tier,
  status: account.status,
  version: account.version,
  passwordSetAt: account.passwordSetAt?.toISOString() ?? null,
  errorCode: account.errorCode,
});

export async function applyNasAccount(
  config: Config,
  sid: DsmSession,
  account: NasAccount,
  email: string,
  enabled: boolean,
  /** Called before the first write that can leave the account unusable if a later step fails. */
  onDisrupt: () => void = () => {},
) {
  let remote;
  try {
    remote = await dsmUser(config, sid, account.username);
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106" || account.nasUid !== null)
      throw error;
    if (!enabled) throw new NasError("nas_account_missing");
    await dsmRequest(
      config,
      "SYNO.Core.User",
      "create",
      {
        name: account.username,
        description: nasMarker(config, account.userId),
        email,
        password: randomBytes(40).toString("base64url"),
        expired: "now",
        notify_by_email: false,
      },
      sid,
    );
    remote = await dsmUser(config, sid, account.username);
  }
  assertOwnership(config, account, remote);
  const memberSchema = z.object({ users: z.array(z.object({ name: z.string() })) });
  const isMember = async (group: string) =>
    memberSchema
      .parse(
        await dsmRequest(
          config,
          "SYNO.Core.Group.Member",
          "list",
          { group, ingroup: true, offset: 0, limit: -1 },
          sid,
        ),
      )
      .users.some((user) => user.name === account.username);
  const changes: { group: string; desired: boolean }[] = [];
  const tierGroups = nasTierGroups(config)[account.tier];
  for (const group of Object.values(nasGroups(config))) {
    const desired = enabled && tierGroups.includes(group);
    if ((await isMember(group)) !== desired) changes.push({ group, desired });
  }
  // Disable before changing privilege, so a partial promotion/demotion never leaves a usable
  // account. With nothing to change (a re-check after an unrelated profile update or sign-in)
  // a signed-in DSM session is left alone.
  if (changes.length > 0 || !enabled) onDisrupt();
  if (changes.length > 0 || !enabled)
    await dsmRequest(
      config,
      "SYNO.Core.User",
      "set",
      { name: account.username, expired: "now" },
      sid,
    );
  for (const { group, desired } of changes) {
    const result = await dsmRequest(
      config,
      "SYNO.Core.Group.Member",
      "change",
      {
        group,
        add_member: desired ? [account.username] : [],
        remove_member: desired ? [] : [account.username],
      },
      sid,
    );
    const checked = z.object({ errors: z.array(z.unknown()).optional() }).parse(result);
    if (checked.errors?.length) throw new NasError("nas_group_update_failed");
    if ((await isMember(group)) !== desired) throw new NasError("nas_group_verification_failed");
  }
  // Re-enable after a group change; otherwise write only what differs (DSM reports the email
  // when asked, so a routine re-check makes no writes).
  if (enabled && (changes.length > 0 || remote.expired !== "normal" || remote.email !== email))
    await dsmRequest(
      config,
      "SYNO.Core.User",
      "set",
      { name: account.username, expired: "normal", email },
      sid,
    );
  const verified = await dsmUser(config, sid, account.username);
  assertOwnership(config, { ...account, nasUid: remote.uid }, verified);
  if ((verified.expired === "normal") !== enabled)
    throw new NasError("nas_state_verification_failed");
  return verified.uid;
}

export async function setNasPassword(
  config: Config,
  sid: DsmSession,
  account: NasAccount,
  password: string,
  identity: string[],
) {
  async function verifiedTarget() {
    const user =
      account.linkedFingerprint !== null
        ? await readLinkedIdentity(config, sid, account)
        : await dsmUser(config, sid, account.username);
    if (account.linkedFingerprint === null) assertOwnership(config, account, user);
    if (account.status !== "ACTIVE" || user.expired !== "normal")
      throw new NasError("nas_account_disabled");
    return user;
  }
  const remote = await verifiedTarget();
  if (!acceptablePassword(password, identity, await passwordStrength(config, sid, password)))
    throw new NasError("nas_password_too_weak");
  await dsmRequest(
    config,
    "SYNO.Core.User.PasswordPolicy",
    "check",
    { name: account.username, description: remote.description, password },
    sid,
  );
  // DSM targets writes by name. Re-check the binding after the two policy requests.
  await verifiedTarget();
  try {
    await dsmRequest(config, "SYNO.Core.User", "set", { name: account.username, password }, sid);
  } catch (error) {
    // A lost response cannot establish whether DSM applied the password.
    if (error instanceof NasError && error.message.startsWith("nas_api_")) throw error;
    throw new NasError("nas_password_result_unknown");
  }
}
