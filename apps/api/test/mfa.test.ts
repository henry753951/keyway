import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { Secret, TOTP } from "otpauth";
import { deviceLabel } from "../src/lib/device.ts";
import {
  decryptSecret,
  encryptSecret,
  mfaKey,
  newRecoveryCodes,
  newTotpSecret,
  recoveryCodeHash,
  totpStep,
  totpUri,
} from "../src/lib/mfa.ts";

const codeAt = (secret: string, timestamp: number) =>
  new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp });

test("seeds round-trip through AES-GCM and tampering is detected", () => {
  const key = randomBytes(32);
  const sealed = encryptSecret(key, "JBSWY3DPEHPK3PXP");
  assert.notEqual(sealed.includes("JBSWY3DPEHPK3PXP"), true);
  assert.equal(decryptSecret(key, sealed), "JBSWY3DPEHPK3PXP");
  const [version, iv, tag, body] = sealed.split(".");
  const ciphertext = Buffer.from(body!, "base64url");
  ciphertext[0] = ciphertext[0]! ^ 1;
  const flipped = `${version}.${iv}.${tag}.${ciphertext.toString("base64url")}`;
  assert.throws(() => decryptSecret(key, flipped));
  assert.throws(() => decryptSecret(randomBytes(32), sealed));
  assert.throws(() => mfaKey(Buffer.alloc(16).toString("base64")));
  assert.equal(mfaKey(undefined), null);
});

test("a TOTP code is accepted once, within one step of clock drift", () => {
  const secret = newTotpSecret();
  const now = 1_800_000_000_000;
  const step = totpStep(secret, codeAt(secret, now), null, now);
  assert.equal(step, Math.floor(now / 30_000));
  // The same code again, or an older one, is refused.
  assert.equal(totpStep(secret, codeAt(secret, now), step, now), null);
  assert.equal(totpStep(secret, codeAt(secret, now - 30_000), step, now), null);
  // The next step is fine; two steps away is not.
  assert.equal(totpStep(secret, codeAt(secret, now + 30_000), step, now), step! + 1);
  assert.equal(totpStep(secret, codeAt(secret, now + 90_000), null, now), null);
  assert.equal(totpStep(secret, "12345", null, now), null);
  assert.match(totpUri(secret, "member"), /^otpauth:\/\/totp\/Keyway:member\?.*secret=/);
});

test("recovery codes are distinct, readable and matched loosely", () => {
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) assert.match(code, /^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const server = "01234567890123456789012345678901";
  assert.equal(
    recoveryCodeHash(server, codes[0]!),
    recoveryCodeHash(server, ` ${codes[0]!.toUpperCase().replace("-", "")} `),
  );
});

test("device labels name the browser and system", () => {
  assert.equal(
    deviceLabel(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    ),
    "Chrome · macOS",
  );
  assert.equal(
    deviceLabel(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    ),
    "Safari · iOS",
  );
  assert.equal(deviceLabel(null), "裝置資訊未記錄");
});
