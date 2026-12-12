import { expect, test } from "bun:test";
import type { AccountSession } from "../src/api/contract";
import { deviceEntries } from "../src/features/account/session-entries";

const now = Date.parse("2026-12-07T12:00:00Z");
const session = (
  id: string,
  device: string,
  hoursAgo: number,
  others: Partial<AccountSession> = {},
): AccountSession => ({
  id,
  authMethod: "PASSKEY",
  approvedBy: null,
  acceptsSignInRequests: true,
  device,
  ipAddress: "10.23.45.33",
  createdAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
  expiresAt: new Date(now + 86_400_000).toISOString(),
  current: false,
  ...others,
});

test("登入裝置: newest first, one browser at one address folded, this device apart", () => {
  const entries = deviceEntries(
    [
      session("a", "Safari · macOS", 50),
      session("here", "Safari · iOS", 1, { current: true }),
      session("b", "Safari · macOS", 5),
      session("c", "Safari · macOS", 8, { ipAddress: "140.116.1.20" }),
      session("old", "Chrome · Windows", 2, { expiresAt: new Date(now - 1).toISOString() }),
    ],
    now,
  );
  expect(entries.map((entry) => entry.sessions.map((item) => item.id))).toEqual([
    ["here"],
    ["b", "a"],
    ["c"],
  ]);
  expect(entries.map((entry) => entry.current)).toEqual([true, false, false]);
});

test("登入裝置: the current sign-in is never folded with an older one of the same browser", () => {
  const entries = deviceEntries(
    [
      session("here", "Chrome · macOS", 1, { current: true }),
      session("older", "Chrome · macOS", 3),
    ],
    now,
  );
  expect(entries.map((entry) => entry.sessions.map((item) => item.id))).toEqual([
    ["here"],
    ["older"],
  ]);
});
