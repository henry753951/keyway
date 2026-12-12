/**
 * Where a Passkey is stored, from the AAGUID its authenticator reported at registration.
 *
 * Registration uses `attestation: "none"`, so the AAGUID is self-asserted: it helps people
 * recognise their own Passkeys and is never an authorization input. Unknown, zeroed or
 * missing AAGUIDs (older credentials, browsers that hide it, most security keys without
 * FIDO metadata) are reported as unknown so the owner can name the Passkey instead.
 * User-Agent, transports and the multi-device flag are deliberately not used to guess.
 *
 * Identifiers checked against the community list at
 * github.com/passkeydeveloper/passkey-authenticator-aaguids (aaguid.json, commit 3ff200dcb393,
 * 2026-09-28). Only widely used providers are listed; extend it from the same source.
 */
export type PasskeyProviderKind = "platform" | "password_manager" | "browser";
export type PasskeyProvider = { name: string; kind: PasskeyProviderKind };

const providers: Record<string, PasskeyProvider> = {
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": { name: "iCloud 鑰匙圈", kind: "platform" },
  "dd4ec289-e01d-41c9-bb89-70fa845d4bf2": { name: "iCloud 鑰匙圈（受管理）", kind: "platform" },
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": { name: "Google 密碼管理工具", kind: "platform" },
  "08987058-cadc-4b81-b6e1-30de50dcbe96": { name: "Windows Hello", kind: "platform" },
  "9ddd1817-af5a-4672-a2b9-3e3dd95000a9": { name: "Windows Hello", kind: "platform" },
  "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": { name: "Windows Hello", kind: "platform" },
  "d3452668-01fd-4c12-926c-83a4204853aa": { name: "Microsoft 密碼管理工具", kind: "platform" },
  "53414d53-554e-4700-0000-000000000000": { name: "Samsung Pass", kind: "platform" },
  "adce0002-35bc-c60a-648b-0b25f1f05503": { name: "Chrome（Mac）", kind: "browser" },
  "b5397666-4885-aa6b-cebf-e52262a439a2": { name: "Chromium 瀏覽器", kind: "browser" },
  "771b48fd-d3d4-4f74-9232-fc157ab0507a": { name: "Edge（Mac）", kind: "browser" },
  "bada5566-a7aa-401f-bd96-45619a55120d": { name: "1Password", kind: "password_manager" },
  "d548826e-79b4-db40-a3d8-11116f7e8349": { name: "Bitwarden", kind: "password_manager" },
  "531126d6-e717-415c-9320-3d9aa6981239": { name: "Dashlane", kind: "password_manager" },
  "50726f74-6f6e-5061-7373-50726f746f6e": { name: "Proton Pass", kind: "password_manager" },
  "fdb141b2-5d84-443e-8a35-4698c205a502": { name: "KeePassXC", kind: "password_manager" },
  "b78a0a55-6ef8-d246-a042-ba0f6d55050c": { name: "LastPass", kind: "password_manager" },
  "b84e4048-15dc-4dd0-8640-f4f60813c8af": { name: "NordPass", kind: "password_manager" },
  "0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6": { name: "Keeper", kind: "password_manager" },
  "f3809540-7f14-49c1-a8b3-8f813b225541": { name: "Enpass", kind: "password_manager" },
};

const ZERO_AAGUID = "00000000-0000-0000-0000-000000000000";

/** The AAGUID worth storing: a well-formed, non-zero UUID, lower-cased; otherwise null. */
export function storedAaguid(value: string | undefined): string | null {
  const aaguid = value?.toLowerCase();
  if (!aaguid || aaguid === ZERO_AAGUID) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(aaguid)
    ? aaguid
    : null;
}

/** The provider this AAGUID is known to belong to, or null when it cannot be told. */
export function passkeyProvider(aaguid: string | null): PasskeyProvider | null {
  return (aaguid && providers[aaguid.toLowerCase()]) || null;
}
