import { expect, test } from "bun:test";
import { Glob } from "bun";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const sources = [...new Glob("**/*.{ts,tsx}").scanSync(src)]
  .filter((path) => !path.endsWith("schema.gen.ts") && !path.includes("dev-mock/"))
  .map((path) => ({ path, text: Bun.file(src + path).text() }));

// docs/UI-PATTERNS.md §6: a Passkey is never shown as a device sensor.
test("no page draws a fingerprint or face icon; a Passkey uses PasskeyIcon", async () => {
  const offenders: string[] = [];
  for (const { path, text } of sources) {
    const imports = /import\s*\{([^}]*)\}\s*from\s*"lucide-react"/.exec(await text)?.[1] ?? "";
    if (/\b(Fingerprint|FingerprintPattern|ScanFace|ScanEye)\b/.test(imports)) offenders.push(path);
  }
  expect(offenders).toEqual([]);
});

test("no copy names a device sensor instead of Passkey", async () => {
  const offenders: string[] = [];
  for (const { path, text } of sources) {
    // Strings only: comments may name what the copy must avoid.
    const strings = (await text).match(/"[^"\n]*"|`[^`]*`|>[^<>{}\n]+</g) ?? [];
    if (strings.some((value) => /Touch ID|Face ID|Windows Hello|臉部辨識|指紋辨識/.test(value)))
      offenders.push(path);
  }
  expect(offenders).toEqual([]);
});
