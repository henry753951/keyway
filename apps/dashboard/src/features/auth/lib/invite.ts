import { ApiError, request } from "@/api/client";
import { parseAs, parseMe, schemas, type Me, type ProviderKey } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { UserFacingError } from "@/lib/errors";

/** What an invitation link shows before the invited person picks a sign-in method. */
export type Invitation = components["schemas"]["Invitation"];

const base = (token: string) => `/invite/${encodeURIComponent(token)}`;

const send = (path: string, body: object) =>
  request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify(body),
  });

/** The invitation behind a link; null when it is unknown, used or expired. */
export async function getInvitation(
  token: string,
  signal?: AbortSignal,
): Promise<Invitation | null> {
  try {
    return parseAs(schemas.Invitation)(await request(base(token), { signal }));
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 410)) return null;
    throw error;
  }
}

/**
 * Creates the invited account's first Passkey and signs it in. Fetches the options first, so
 * Safari may ask for a second press (the caller shows PRESS_AGAIN then).
 */
export async function acceptWithPasskey(token: string): Promise<Me> {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseCreationOptionsFromJSON !== "function"
  )
    throw new UserFacingError("此瀏覽器不支援 Passkey；請更新瀏覽器或改用其他登入方式。");
  const issued = parseAs(schemas.PasskeyOptions)(await send(`${base(token)}/passkey/options`, {}));
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    issued.options as unknown as PublicKeyCredentialCreationOptionsJSON,
  );
  // Lets this Passkey keep the NAS password's encrypted copy, as on the Passkey page.
  publicKey.extensions = { ...publicKey.extensions, prf: {} };
  const credential = await navigator.credentials.create({ publicKey });
  if (!(credential instanceof PublicKeyCredential))
    throw new UserFacingError("未取得 Passkey 憑證。");
  return parseMe(
    await send(`${base(token)}/passkey/verify`, {
      challengeId: issued.challengeId,
      credential: credential.toJSON(),
    }),
  );
}

/**
 * Leaves for GitHub / Discord; the server links the account and signs it in on return. A
 * failure comes back to `/invite/<token>?error=invalid|provider|rate_limited`.
 */
export function acceptWithProvider(token: string, provider: ProviderKey): void {
  window.location.assign(`/api/v1${base(token)}/oauth/${provider}/start`);
}
