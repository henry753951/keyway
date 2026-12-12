import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

/**
 * AES-256-GCM sealing under a key derived (HKDF-SHA256) from a deployment secret, one key per
 * `purpose`. The label is authenticated, so a sealed value cannot be moved to another row.
 * The same scheme as the gateway identity keys, with a Keyway-only secret.
 */

const derive = (secret: string, purpose: string) =>
  Buffer.from(hkdfSync("sha256", secret, "", `keyway-seal/${purpose}`, 32));

/** Which secret a value was sealed with (never the secret itself). */
export const sealSecretFingerprint = (secret: string) =>
  createHash("sha256").update(derive(secret, "fingerprint")).digest("hex");

export function seal(secret: string, purpose: string, label: string, plain: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(secret, purpose), iv);
  cipher.setAAD(Buffer.from(label));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

/** The plaintext, or null when it was sealed with another secret, purpose or label, or altered. */
export function unseal(
  secret: string,
  purpose: string,
  label: string,
  sealed: string,
): Buffer | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 12 + 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", derive(secret, purpose), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(label));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
  } catch {
    return null;
  }
}
