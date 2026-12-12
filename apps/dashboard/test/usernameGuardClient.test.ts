import { afterEach, expect, test } from "bun:test";
import { changeUsername } from "../src/api/client";
import { withReauth } from "../src/features/account/reauth/reauth-context";
import { errorMessage } from "../src/lib/errors";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("SAML username identity guard explains migration first and never retries the rename", async () => {
  for (const id of [undefined, "admin-target"]) {
    let calls = 0;
    let reauths = 0;
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ error: "username_saml_identity_in_use" }, { status: 409 });
    };
    const failure = await withReauth(
      () => changeUsername({ username: "renamed", expectedUsername: "member" }, id),
      async () => (reauths++, true),
    ).catch((error: unknown) => error);
    expect(errorMessage(failure, "fallback")).toContain("應用與 SP 的既有身分遷移");
    expect(errorMessage(failure, "fallback")).toContain("不可只切換 NameID 設定");
    expect(calls).toBe(1);
    expect(reauths).toBe(0);
  }
});
