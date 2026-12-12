import { ApiError } from "@/api/client";
import {
  getRevealOptions,
  getVaultOptions,
  revealSealed,
  saveVault,
  type VaultOptions,
} from "./client";
import { fromBase64Url, openPassword, randomBytes, sealPassword } from "./vault-crypto";

/** Why the password was not stored or cannot be shown; each maps to one sentence in the UI. */
export type VaultProblem =
  | "unsupported" // no WebAuthn, or this Passkey/authenticator has no PRF
  | "no_passkey"
  | "cancelled"
  | "not_stored"
  | "rate_limited"
  | "failed";

export class VaultError extends Error {
  constructor(readonly problem: VaultProblem) {
    super(problem);
  }
}

type PrfAssertion = {
  credential: PublicKeyCredentialJSON;
  credentialId: string;
  prfOutput: ArrayBuffer;
};

/**
 * One Passkey assertion for a server challenge, asking the authenticator for its PRF output.
 * The PRF output stays here: it is removed from the JSON sent to the server.
 */
async function prfAssertion(
  issued: VaultOptions,
  prf: AuthenticationExtensionsPRFInputs,
): Promise<PrfAssertion> {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function"
  )
    throw new VaultError("unsupported");
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(issued.options);
  publicKey.extensions = { ...publicKey.extensions, prf };
  let assertion: Credential | null;
  try {
    assertion = await navigator.credentials.get({ publicKey });
  } catch (error) {
    if (error instanceof DOMException && ["NotAllowedError", "AbortError"].includes(error.name))
      throw new VaultError("cancelled");
    throw new VaultError("unsupported");
  }
  if (!(assertion instanceof PublicKeyCredential)) throw new VaultError("cancelled");
  const first = assertion.getClientExtensionResults().prf?.results?.first;
  if (!first) throw new VaultError("unsupported");
  const prfOutput =
    first instanceof ArrayBuffer
      ? first
      : new Uint8Array(first.buffer, first.byteOffset, first.byteLength).slice().buffer;
  const credential = assertion.toJSON();
  // Never send the PRF output: the server refuses requests that include it.
  const { prf: _prf, ...extensions } = credential.clientExtensionResults as Record<string, unknown>;
  return {
    credential: { ...credential, clientExtensionResults: extensions },
    credentialId: assertion.id,
    prfOutput,
  };
}

function apiProblem(error: unknown): VaultError {
  if (error instanceof VaultError) return error;
  if (error instanceof ApiError) {
    if (error.code === "no_passkey") return new VaultError("no_passkey");
    if (error.code === "nas_password_not_stored") return new VaultError("not_stored");
    if (error.code === "rate_limited") return new VaultError("rate_limited");
  }
  return new VaultError("failed");
}

/**
 * Stores an encrypted copy of a password that was just set at `version`. Needs a Passkey with
 * PRF; any problem leaves nothing stored, and the NAS password stays set either way. Pass
 * options fetched ahead (`ready`) when this runs from a click, so the request stays inside it.
 */
export async function storePassword(
  input: { userId: string; version: number; password: string },
  ready: VaultOptions | null = null,
): Promise<void> {
  try {
    const issued = ready ?? (await getVaultOptions());
    const prfSalt = randomBytes(32);
    // Whichever of the account's Passkeys answers, its PRF output for this salt wraps the key.
    const assertion = await prfAssertion(issued, { eval: { first: prfSalt } });
    const sealed = await sealPassword({
      password: input.password,
      userId: input.userId,
      credentialId: assertion.credentialId,
      prfOutput: assertion.prfOutput,
      prfSalt,
    });
    await saveVault({
      challengeId: issued.challengeId,
      credential: assertion.credential,
      version: input.version,
      sealed,
    });
  } catch (error) {
    throw apiProblem(error);
  }
}

/**
 * Seals a password that is about to be set, with one Passkey assertion whose PRF output wraps
 * the key. The assertion goes with the password change itself and is also its re-check, so
 * setting a password and keeping its copy is one Passkey prompt (signing UX, 2026-12-03).
 * Pass options fetched ahead (`ready`) so the request starts inside the click.
 */
export async function sealForChange(
  input: { userId: string; password: string },
  ready: VaultOptions | null = null,
) {
  try {
    const issued = ready ?? (await getVaultOptions());
    const prfSalt = randomBytes(32);
    const assertion = await prfAssertion(issued, { eval: { first: prfSalt } });
    const sealed = await sealPassword({
      password: input.password,
      userId: input.userId,
      credentialId: assertion.credentialId,
      prfOutput: assertion.prfOutput,
      prfSalt,
    });
    return { challengeId: issued.challengeId, credential: assertion.credential, sealed };
  } catch (error) {
    throw apiProblem(error);
  }
}

/**
 * Asks for the Passkey that holds a wrapped key and decrypts the copy here. With options
 * fetched ahead (`ready`), the Passkey request starts synchronously inside the click, which
 * WebKit needs to open its sheet.
 */
export async function revealPassword(
  userId: string,
  ready: VaultOptions | null = null,
): Promise<string> {
  try {
    const issued = ready ?? (await getRevealOptions());
    const [only] = issued.salts;
    const assertion = await prfAssertion(
      issued,
      issued.salts.length === 1 && only
        ? { eval: { first: fromBase64Url(only.prfSalt) } }
        : {
            evalByCredential: Object.fromEntries(
              issued.salts.map((salt) => [
                salt.credentialId,
                { first: fromBase64Url(salt.prfSalt) },
              ]),
            ),
          },
    );
    const sealed = await revealSealed(issued.challengeId, assertion.credential);
    try {
      return await openPassword(sealed, {
        userId,
        credentialId: assertion.credentialId,
        prfOutput: assertion.prfOutput,
      });
    } catch {
      throw new VaultError("not_stored");
    }
  } catch (error) {
    throw apiProblem(error);
  }
}

export const vaultMessages: Record<VaultProblem, string> = {
  unsupported: "這台裝置的 Passkey 不支援加密保存，請自行記下密碼。",
  no_passkey: "你還沒有 Passkey，無法加密保存，請自行記下密碼。",
  cancelled: "已取消 Passkey 驗證。",
  not_stored: "這組密碼無法查看（設定時未加密保存），可以重新產生。",
  rate_limited: "查看次數太多，請一小時後再試。",
  failed: "暫時無法完成，請稍後再試。",
};
