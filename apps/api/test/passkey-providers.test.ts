import assert from "node:assert/strict";
import test from "node:test";
import { passkeyProvider, storedAaguid } from "../src/features/account/passkey-providers.ts";

test("only well-formed, non-zero AAGUIDs are stored", () => {
  assert.equal(storedAaguid(undefined), null);
  assert.equal(storedAaguid("00000000-0000-0000-0000-000000000000"), null);
  assert.equal(storedAaguid("not-a-uuid"), null);
  assert.equal(
    storedAaguid("FBFC3007-154E-4ECC-8C0B-6E020557D7BD"),
    "fbfc3007-154e-4ecc-8c0b-6e020557d7bd",
  );
});

test("a known AAGUID names its provider; anything else stays unknown", () => {
  assert.deepEqual(passkeyProvider("08987058-cadc-4b81-b6e1-30de50dcbe96"), {
    name: "Windows Hello",
    kind: "platform",
  });
  assert.equal(
    passkeyProvider("ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4")?.name,
    "Google 密碼管理工具",
  );
  assert.equal(passkeyProvider(null), null);
  assert.equal(passkeyProvider("12345678-1234-1234-1234-123456789abc"), null);
});
