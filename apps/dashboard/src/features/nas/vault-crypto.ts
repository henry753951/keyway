/**
 * The SMB password's encrypted copy, made and opened only in the browser.
 *
 * A random 256-bit data key encrypts the password (AES-256-GCM, AAD = user). The data key is
 * wrapped (AES-256-GCM, AAD = user + Passkey) under a key derived with HKDF-SHA-256 from the
 * Passkey's PRF output. The server stores the ciphertexts and salt but never the PRF output,
 * the wrapping key or the data key, so it cannot decrypt the copy.
 */
export type SealedPassword = {
  ciphertext: string;
  iv: string;
  prfSalt: string;
  wrappedKey: string;
  wrapIv: string;
};

const INFO = new TextEncoder().encode("keyway-nas-password-v1");
const encode = (value: string) => new TextEncoder().encode(value);
const passwordAad = (userId: string) => encode(`${userId}:nas-password`);
const keyAad = (userId: string, credentialId: string) =>
  encode(`${userId}:nas-password-key:${credentialId}`);

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
export const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

async function wrappingKey(prfOutput: BufferSource, prfSalt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey("raw", prfOutput, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: prfSalt, info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
const gcm = (iv: Uint8Array<ArrayBuffer>, additionalData: Uint8Array<ArrayBuffer>) => ({
  name: "AES-GCM",
  iv,
  additionalData,
});

/** Encrypts the password for one Passkey whose PRF output for prfSalt is given. */
export async function sealPassword(input: {
  password: string;
  userId: string;
  credentialId: string;
  prfOutput: BufferSource;
  prfSalt: Uint8Array<ArrayBuffer>;
}): Promise<SealedPassword> {
  const dataKey = randomBytes(32);
  try {
    const key = await crypto.subtle.importKey("raw", dataKey, "AES-GCM", false, ["encrypt"]);
    const iv = randomBytes(12);
    const ciphertext = await crypto.subtle.encrypt(
      gcm(iv, passwordAad(input.userId)),
      key,
      encode(input.password),
    );
    const wrapIv = randomBytes(12);
    const wrappedKey = await crypto.subtle.encrypt(
      gcm(wrapIv, keyAad(input.userId, input.credentialId)),
      await wrappingKey(input.prfOutput, input.prfSalt),
      dataKey,
    );
    return {
      ciphertext: toBase64Url(new Uint8Array(ciphertext)),
      iv: toBase64Url(iv),
      prfSalt: toBase64Url(input.prfSalt),
      wrappedKey: toBase64Url(new Uint8Array(wrappedKey)),
      wrapIv: toBase64Url(wrapIv),
    };
  } finally {
    dataKey.fill(0);
  }
}

/** Opens the copy; rejects (OperationError) for the wrong Passkey, user or tampered data. */
export async function openPassword(
  sealed: SealedPassword,
  input: { userId: string; credentialId: string; prfOutput: BufferSource },
): Promise<string> {
  const dataKey = new Uint8Array(
    await crypto.subtle.decrypt(
      gcm(fromBase64Url(sealed.wrapIv), keyAad(input.userId, input.credentialId)),
      await wrappingKey(input.prfOutput, fromBase64Url(sealed.prfSalt)),
      fromBase64Url(sealed.wrappedKey),
    ),
  );
  try {
    const key = await crypto.subtle.importKey("raw", dataKey, "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt(
      gcm(fromBase64Url(sealed.iv), passwordAad(input.userId)),
      key,
      fromBase64Url(sealed.ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } finally {
    dataKey.fill(0);
  }
}
