import { expect, test } from "bun:test";
import { appHue, appMonogram } from "../src/components/app-tile";
import { normaliseOtp, otpGroups } from "../src/features/auth/components/otp-code";

test("a pasted or autofilled code keeps only its digits, up to the code length", () => {
  expect(normaliseOtp("1234 5678", 8)).toBe("12345678");
  expect(normaliseOtp("1234-5678", 8)).toBe("12345678");
  expect(normaliseOtp(" 12 34 56 ", 6)).toBe("123456");
  expect(normaliseOtp("驗證碼：8765 4321，10 分鐘內有效", 8)).toBe("87654321");
  expect(normaliseOtp("１２３４５６７８", 8)).toBe("12345678");
  expect(normaliseOtp("123456789", 8)).toBe("12345678");
  expect(normaliseOtp("abc", 8)).toBe("");
});

test("an even code splits into two halves; an odd one stays whole", () => {
  expect(otpGroups(8)).toEqual([4, 4]);
  expect(otpGroups(6)).toEqual([3, 3]);
  expect(otpGroups(5)).toEqual([5]);
});

test("an app without an icon gets the same hue and monogram everywhere", () => {
  expect(appHue("Proxmox")).toBe(appHue(" proxmox "));
  expect(appHue("Proxmox")).not.toBe(appHue("Grafana"));
  expect(appHue("Proxmox")).toBeGreaterThanOrEqual(0);
  expect(appHue("Proxmox")).toBeLessThan(360);
  expect(appMonogram("proxmox")).toBe("P");
  expect(appMonogram("團隊 NAS")).toBe("團");
  expect(appMonogram("  ")).toBe("?");
});
