import { expect, test } from "bun:test";
import {
  canSkipReauth,
  codeReady,
  reauthMethods,
} from "../src/features/account/reauth/reauth-methods";

test("the strongest method is the single primary; the rest are quiet alternatives", () => {
  const off = { emailCode: false };
  expect(reauthMethods({ ...off, passkey: true, mfa: true })).toEqual({
    primary: "passkey",
    others: ["totp", "recovery"],
  });
  expect(reauthMethods({ ...off, passkey: false, mfa: true })).toEqual({
    primary: "totp",
    others: ["recovery"],
  });
  expect(reauthMethods({ ...off, passkey: true, mfa: false })).toEqual({
    primary: "passkey",
    others: [],
  });
  expect(reauthMethods({ ...off, passkey: false, mfa: false })).toBeNull();
  // With mail configured, an email code comes right after a Passkey.
  expect(reauthMethods({ passkey: true, emailCode: true, mfa: true })).toEqual({
    primary: "passkey",
    others: ["email", "totp", "recovery"],
  });
  expect(reauthMethods({ passkey: false, emailCode: true, mfa: false })).toEqual({
    primary: "email",
    others: [],
  });
  // A GitHub / Discord-only account still has a way: its linked account.
  expect(reauthMethods({ ...off, passkey: false, mfa: false, providers: ["github"] })).toEqual({
    primary: "github",
    others: [],
  });
  expect(
    reauthMethods({ passkey: true, emailCode: true, mfa: true, providers: ["github", "discord"] }),
  ).toEqual({ primary: "passkey", others: ["email", "github", "discord", "totp", "recovery"] });
});

test("codes are submittable only when complete for their method", () => {
  expect(codeReady("email", "12345678")).toBe(true);
  expect(codeReady("email", "123456")).toBe(false);
  expect(codeReady("totp", "123456")).toBe(true);
  expect(codeReady("totp", "12345a")).toBe(false);
  expect(codeReady("recovery", "  abcd-efg ")).toBe(true);
  expect(codeReady("recovery", "abcd")).toBe(false);
  expect(codeReady("passkey", "anything")).toBe(false);
});

test("administrator verification offers only a Passkey or authenticator code", () => {
  const options = {
    passkey: true,
    emailCode: true,
    mfa: true,
    providers: ["github", "discord"] as const,
  };
  expect(reauthMethods(options, "strong")).toEqual({ primary: "passkey", others: ["totp"] });
  expect(reauthMethods({ ...options, passkey: false }, "strong")).toEqual({
    primary: "totp",
    others: [],
  });
  expect(reauthMethods({ ...options, passkey: false, mfa: false }, "strong")).toBeNull();
});

test("a fresh email verification timestamp never skips a strong check", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  const fresh = new Date(now + 60_000).toISOString();
  expect(canSkipReauth("general", fresh, now)).toBe(true);
  expect(canSkipReauth("strong", fresh, now)).toBe(false);
  expect(canSkipReauth("general", null, now)).toBe(false);
  expect(canSkipReauth("general", new Date(now + 5_000).toISOString(), now)).toBe(false);
});
