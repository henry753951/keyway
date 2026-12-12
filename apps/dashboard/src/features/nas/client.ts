import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import type { SealedPassword } from "./vault-crypto";

export type NasAccount = components["schemas"]["NasAccount"];
export type NasOverview = components["schemas"]["NasOverview"];
const parseAccount = parseAs(schemas.NasAccount);
export const getMyNas = async (signal?: AbortSignal) =>
  parseAs(schemas.NasStatus)(await request("/me/nas", { signal }));
export const getNasOverview = async (signal?: AbortSignal): Promise<NasOverview> =>
  parseAs(schemas.NasOverview)(await request("/admin/nas", { signal }));
/**
 * Sets the SMB password. With `vault` (the encrypted copy and the Passkey assertion that sealed
 * it) the copy is stored in the same request, and that one assertion is also the re-check.
 */
export async function changeNasPassword(
  account: NasAccount,
  password: string,
  vault?: { challengeId: string; credential: PublicKeyCredentialJSON; sealed: SealedPassword },
): Promise<NasAccount> {
  return parseAccount(
    await request("/me/nas/password", {
      ...jsonBody("PUT", { version: account.version, password, ...(vault && { vault }) }),
      invalidate: false,
    }),
  );
}
export async function checkNasPassword(
  password: string,
): Promise<components["schemas"]["NasPasswordStrength"]> {
  return parseAs(schemas.NasPasswordStrength)(
    await request("/me/nas/password-strength", {
      ...jsonBody("POST", { password }),
      invalidate: false,
    }),
  );
}
export const nasStatus = {
  APPLYING: "套用中",
  ACTIVE: "已啟用",
  DISABLED: "已停用",
  ERROR: "設定失敗",
} as const;

export type VaultOptions = {
  challengeId: string;
  options: PublicKeyCredentialRequestOptionsJSON;
  salts: { credentialId: string; prfSalt: string }[];
};
function parseVaultOptions(value: unknown): VaultOptions {
  const item = parseAs(schemas.NasVaultOptions)(value);
  // The WebAuthn options pass through whole; the browser reads the rest.
  return { ...item, options: item.options as unknown as PublicKeyCredentialRequestOptionsJSON };
}
const parseSealed = (value: unknown): SealedPassword => parseAs(schemas.NasPasswordSealed)(value);
const post = (path: string, body?: unknown) =>
  request(path, { ...jsonBody("POST", body ?? {}), invalidate: false });
export const getVaultOptions = async () =>
  parseVaultOptions(await post("/me/nas/password/vault/options"));
export async function saveVault(input: {
  challengeId: string;
  credential: PublicKeyCredentialJSON;
  version: number;
  sealed: SealedPassword;
}): Promise<void> {
  await request("/me/nas/password/vault", { ...jsonBody("PUT", input), invalidate: false });
}
export const getRevealOptions = async () =>
  parseVaultOptions(await post("/me/nas/password/reveal/options"));
export const revealSealed = async (challengeId: string, credential: PublicKeyCredentialJSON) =>
  parseSealed(await post("/me/nas/password/reveal", { challengeId, credential }));
