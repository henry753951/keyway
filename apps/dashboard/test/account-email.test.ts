import { afterEach, expect, test } from "bun:test";
import {
  getMyPendingEmail,
  startMyEmailChange,
  verifyMyEmailChange,
} from "../src/features/account/email/client";
import { looksLikeEmail } from "../src/features/account/email/email-editor";
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
test("a self-service email edit sends the new address separately from its proof", async () => {
  const email = "sample@example.test";
  const pending = { email, expiresAt: new Date(Date.now() + 600000).toISOString() };
  const calls: unknown[] = [];
  globalThis.fetch = async (path, options) => {
    const method = options?.method ?? "GET";
    expect(options?.credentials).toBe("same-origin");
    calls.push([method, String(path), options?.body ? JSON.parse(String(options.body)) : null]);
    return Response.json(
      method === "GET" ? { pending } : String(path).endsWith("/verify") ? { email } : pending,
    );
  };
  expect(looksLikeEmail(email)).toBe(true);
  expect(looksLikeEmail("missing-domain@")).toBe(false);
  expect(await startMyEmailChange(email)).toEqual(pending);
  expect(await getMyPendingEmail()).toEqual(pending);
  expect(await verifyMyEmailChange("12345678")).toBe(email);
  expect(calls).toEqual([
    ["POST", "/api/v1/me/email", { email }],
    ["GET", "/api/v1/me/email", null],
    ["POST", "/api/v1/me/email/verify", { code: "12345678" }],
  ]);
});
test("a rejected proof or concurrent change cannot appear as a successful update", async () => {
  for (const [status, error] of [
    [400, "invalid_code"],
    [409, "email_in_use"],
  ] as const) {
    globalThis.fetch = async () => Response.json({ error }, { status });
    await expect(verifyMyEmailChange("00000000")).rejects.toMatchObject({ status, code: error });
  }
});
