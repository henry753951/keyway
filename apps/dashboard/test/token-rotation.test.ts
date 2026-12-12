import { afterEach, expect, test } from "bun:test";
import {
  revokePreviousToken,
  rotateToken,
  type AccessToken,
} from "../src/features/access-tokens/client";
import {
  DEFAULT_OVERLAP_HOURS,
  overlapHours,
  previousDeadline,
  rotatable,
  rotationNotice,
} from "../src/features/access-tokens/rotation-model";
import { revokePreviousApiToken } from "../src/features/api-tokens/client";
import { revokePreviousServiceToken } from "../src/features/app-routes/access-client";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const now = Date.parse("2026-12-13T16:00:00.000Z");
const at = (hours: number) => new Date(now + hours * 3600000).toISOString();

test("Keyway keeps the one-hour default and supports 0 to 24 whole hours", () => {
  expect(DEFAULT_OVERLAP_HOURS).toBe(1);
  for (let h = 0; h <= 24; h++) expect(overlapHours(String(h))).toBe(h);
  for (const raw of ["", " ", "1.5", "-1", "25", "1e1", "+1", "NaN"])
    expect(overlapHours(raw)).toBeNull();
});
test("the previous key is usable only before both deadlines", () => {
  const active = { expiresAt: at(2), previousValidUntil: at(24), revokedAt: null };
  expect(previousDeadline(active, now)).toBe(at(2));
  expect(previousDeadline({ ...active, expiresAt: null }, now)).toBe(at(24));
  expect(previousDeadline(active, now + 2 * 3600000)).toBeNull();
  for (const previousValidUntil of [null, at(0), at(-1), "invalid"]) {
    expect(previousDeadline({ ...active, previousValidUntil }, now)).toBeNull();
  }
  expect(previousDeadline({ ...active, revokedAt: at(-1) }, now)).toBeNull();
  expect(rotationNotice({ ...active, previousValidUntil: null }, now)).toContain("已失效");
});
test("only personal route tokens on the personal page and service tokens in administration offer rotation", () => {
  expect(rotatable("me", "PERSONAL")).toBe(true);
  expect(rotatable("me", "SERVICE")).toBe(false);
  expect(rotatable("admin", "PERSONAL")).toBe(false);
  expect(rotatable("admin", "SERVICE")).toBe(true);
});
test("route rotations post the chosen overlap and parse the created-token response", async () => {
  const item: AccessToken = {
    id: "sample",
    name: "Sample",
    prefix: "test",
    kind: "PERSONAL",
    owner: null,
    routes: [],
    scopes: ["GATEWAY"],
    rateLimit: null,
    directoryRateLimit: null,
    expiresAt: null,
    revokedAt: null,
    lastUsedAt: null,
    useCount: 0,
    rotatedAt: at(0),
    previousValidUntil: at(1),
    createdAt: at(-1),
  };
  for (const scope of ["me", "admin"] as const) {
    globalThis.fetch = async (path, options) => {
      expect(String(path)).toBe(`/api/v1/${scope}/access-tokens/test%2Fid/rotate`);
      expect(options?.method).toBe("POST");
      expect(JSON.parse(String(options?.body))).toEqual({ overlapHours: 1 });
      return Response.json({ item, token: "synthetic" });
    };
    expect((await rotateToken(scope, "test/id", 1)).item.id).toBe(item.id);
  }
});
test("ending an overlap only calls revoke-previous on the appropriate resource", async () => {
  const calls: string[] = [];
  globalThis.fetch = async (path, options) => {
    calls.push(String(path));
    expect(options?.method).toBe("POST");
    expect(options?.credentials).toBe("same-origin");
    expect(JSON.parse(String(options?.body))).toEqual({});
    return Response.json({ ok: true });
  };
  await revokePreviousToken("me", "test");
  await revokePreviousToken("admin", "test");
  await revokePreviousApiToken("test");
  await revokePreviousServiceToken("my/route", "test/id");
  expect(calls).toEqual([
    "/api/v1/me/access-tokens/test/revoke-previous",
    "/api/v1/admin/access-tokens/test/revoke-previous",
    "/api/v1/me/api-tokens/test/revoke-previous",
    "/api/v1/admin/app-routes/my%2Froute/service-tokens/test%2Fid/revoke-previous",
  ]);
  globalThis.fetch = async () => Response.json({ error: "no_previous" }, { status: 409 });
  await expect(revokePreviousApiToken("test")).rejects.toMatchObject({
    code: "no_previous",
    status: 409,
  });
  globalThis.fetch = async () => Response.json({ ok: false });
  await expect(revokePreviousToken("me", "test")).rejects.toThrow();
});
