import { expect, test } from "bun:test";
import { ApiError } from "../src/api/client";
import { ReauthCancelled, withReauth } from "../src/features/account/reauth/reauth-context";
import type { ReauthMode } from "../src/features/account/reauth/reauth-methods";

test("both the action and the server can require a strong verification", async () => {
  for (const [requested, error, expected] of [
    ["general", "recent_login_required", "general"],
    ["strong", "recent_login_required", "strong"],
    ["general", "strong_factor_required", "strong"],
    ["strong", "strong_factor_required", "strong"],
  ] as const) {
    const modes: ReauthMode[] = [];
    let calls = 0;
    const result = await withReauth(
      async () => {
        if (++calls === 1) throw new ApiError(403, "驗證", error);
        return "ok";
      },
      async (mode) => {
        modes.push(mode);
        return true;
      },
      requested,
    );
    expect(result).toBe("ok");
    expect(modes).toEqual([expected]);
    expect(calls).toBe(2);
  }
});

test("cancelling step-up never retries and a second refusal cannot loop", async () => {
  let calls = 0;
  let asks = 0;
  const refused = async () => {
    calls++;
    throw new ApiError(403, "請再驗證", "strong_factor_required");
  };
  await expect(withReauth(refused, async () => false, "strong")).rejects.toBeInstanceOf(
    ReauthCancelled,
  );
  expect(calls).toBe(1);
  calls = 0;
  await expect(
    withReauth(
      refused,
      async () => {
        asks++;
        return true;
      },
      "strong",
    ),
  ).rejects.toMatchObject({ code: "strong_factor_required" });
  expect([calls, asks]).toEqual([2, 1]);
});

test("do not replay other errors even for an administrator action", async () => {
  for (const [status, code] of [
    [401, "strong_factor_required"],
    [403, "forbidden"],
    [409, "last_admin"],
  ] as const) {
    let asks = 0;
    await expect(
      withReauth(
        async () => {
          throw new ApiError(status, "停止", code);
        },
        async () => {
          asks++;
          return true;
        },
        "strong",
      ),
    ).rejects.toMatchObject({ status, code });
    expect(asks).toBe(0);
  }
});
