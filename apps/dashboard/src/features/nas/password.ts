export const passwordCharsets = [
  "ABCDEFGHJKLMNPQRSTUVWXYZ",
  "abcdefghijkmnpqrstuvwxyz",
  "23456789",
  "!#%+-=?@_~",
] as const;
export const GENERATED_LENGTH = 24;

/**
 * 24 characters from an unambiguous set with every class present (~145 bits), drawn without
 * modulo bias. `random` is injectable for tests; it defaults to the platform CSPRNG.
 */
export function randomPassword(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  const all = passwordCharsets.join("");
  const limit = 256 - (256 % all.length);
  const buffer = new Uint8Array(64);
  for (;;) {
    let value = "";
    while (value.length < GENERATED_LENGTH) {
      for (const byte of random(buffer)) {
        if (byte < limit) value += all[byte % all.length];
        if (value.length === GENERATED_LENGTH) break;
      }
    }
    if (passwordCharsets.every((chars) => [...value].some((char) => chars.includes(char))))
      return value;
  }
}
