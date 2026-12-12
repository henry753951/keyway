import { describe, expect, test } from "bun:test";
import {
  RESEND_MS,
  endedTitle,
  secondsLeft,
  signInFlow,
  stepDepth,
  type SignInEvent,
  type SignInStep,
} from "../src/features/auth/lib/sign-in-flow";

const request = {
  requestId: "6f1c0c55-2b52-4d8a-9a43-35b0f5b1a0e1",
  number: 42,
  expiresAt: "2026-12-06T10:15:00.000Z",
};
const run = (events: SignInEvent[], from: SignInStep = { name: "identity" }) =>
  events.reduce(signInFlow, from);

describe("member sign-in after the email step", () => {
  test("the email step leads to the choice, never straight to a code field", () => {
    expect(run([{ type: "started", request }])).toEqual({ name: "choose", request });
  });

  test("寄送驗證碼 opens the code field with the resend cooldown", () => {
    expect(
      run([
        { type: "started", request },
        { type: "mailed", at: 1_000 },
      ]),
    ).toEqual({
      name: "code",
      request,
      resendAt: 1_000 + RESEND_MS,
    });
  });

  test("用其他裝置核准 shows the number, then how it ended", () => {
    const asked = run([
      { type: "started", request },
      { type: "asked", expiresAt: request.expiresAt },
    ]);
    expect(asked).toEqual({ name: "device", request, state: "pending" });
    expect(signInFlow(asked, { type: "answered", state: "denied" })).toEqual({
      name: "device",
      request,
      state: "denied",
    });
  });

  test("改用驗證碼 from the number, and 重新寄送 restarts the cooldown", () => {
    const code = run([
      { type: "started", request },
      { type: "asked", expiresAt: request.expiresAt },
      { type: "mailed", at: 5_000 },
    ]);
    expect(code).toEqual({ name: "code", request, resendAt: 5_000 + RESEND_MS });
    expect(signInFlow(code, { type: "mailed", at: 90_000 })).toEqual({
      name: "code",
      request,
      resendAt: 90_000 + RESEND_MS,
    });
  });

  test("events that do not belong to a step change nothing", () => {
    const identity: SignInStep = { name: "identity" };
    expect(signInFlow(identity, { type: "mailed", at: 1 })).toBe(identity);
    expect(signInFlow(identity, { type: "asked", expiresAt: request.expiresAt })).toBe(identity);
    const code = run([
      { type: "started", request },
      { type: "mailed", at: 1 },
    ]);
    expect(signInFlow(code, { type: "asked", expiresAt: request.expiresAt })).toBe(code);
    expect(signInFlow(code, { type: "answered", state: "expired" })).toBe(code);
    const choose = run([{ type: "started", request }]);
    expect(signInFlow(choose, { type: "started", request })).toBe(choose);
  });

  test("返回 and 使用其他帳號 go back to the email; an authenticator comes after", () => {
    const code = run([
      { type: "started", request },
      { type: "mailed", at: 1 },
    ]);
    expect(signInFlow(code, { type: "restart" })).toEqual({ name: "identity" });
    expect(signInFlow(code, { type: "second-step" })).toEqual({ name: "mfa" });
  });

  test("screens slide forward and back in order", () => {
    expect(stepDepth.identity).toBeLessThan(stepDepth.choose);
    expect(stepDepth.choose).toBeLessThan(stepDepth.code);
    expect(stepDepth.device).toBe(stepDepth.code);
    expect(stepDepth.code).toBeLessThan(stepDepth.mfa);
  });
});

describe("cooldown and endings", () => {
  test("seconds round up and stop at zero", () => {
    expect(secondsLeft(60_000, 0)).toBe(60);
    expect(secondsLeft(60_000, 59_001)).toBe(1);
    expect(secondsLeft(60_000, 60_000)).toBe(0);
    expect(secondsLeft(60_000, 90_000)).toBe(0);
  });

  test("only an ended request has a title", () => {
    expect(endedTitle("pending")).toBeNull();
    expect(endedTitle("approved")).toBeNull();
    for (const state of ["denied", "mismatch", "expired", "cancelled"] as const)
      expect(endedTitle(state)).toBeTruthy();
  });
});
