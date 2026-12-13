import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { nasDesiredKey, planNasWork, type NasDesired } from "../src/features/nas/sync.ts";
import type { NasAccount } from "../src/generated/prisma/client.ts";

const now = new Date("2026-11-27T12:00:00Z");
const desired: NasDesired = {
  enabled: true,
  tier: "ADMIN",
  username: "kw_member_0123abcd",
  email: "member@example.test",
};
const synced = (overrides: Partial<NasAccount> = {}): NasAccount => ({
  userId: randomUUID(),
  username: desired.username,
  nasUid: 1030,
  linkedFingerprint: null,
  tier: "ADMIN",
  status: "ACTIVE",
  version: 3,
  passwordSetAt: null,
  errorCode: null,
  appliedEmail: desired.email,
  attemptedKey: nasDesiredKey(desired),
  attempts: 0,
  nextAttemptAt: null,
  verifiedAt: new Date(now.getTime() - 60_000),
  leaseToken: null,
  leaseUntil: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

test("an account matching its assignment needs no DSM work, however often it is checked", () => {
  assert.equal(planNasWork(synced(), desired, now), "none");
  assert.equal(planNasWork(synced({ updatedAt: minutes(-60 * 24) }), desired, now), "none");
});

test("privilege, identity or status differences are applied; email and drift checks refresh", () => {
  assert.equal(planNasWork(synced({ tier: "MEMBER" }), desired, now), "apply");
  assert.equal(planNasWork(synced({ username: "kw_old_0123abcd" }), desired, now), "apply");
  assert.equal(planNasWork(synced({ nasUid: null }), desired, now), "apply");
  assert.equal(planNasWork(synced({ status: "APPLYING" }), desired, now), "apply");
  assert.equal(planNasWork(synced(), { ...desired, enabled: false }, now), "apply");
  assert.equal(planNasWork(synced({ appliedEmail: "old@example.test" }), desired, now), "refresh");
  assert.equal(planNasWork(synced({ verifiedAt: minutes(-6 * 60) }), desired, now), "refresh");
  assert.equal(planNasWork(synced({ verifiedAt: null }), desired, now), "refresh");
});

test("a revoked account is left alone once DSM has it disabled", () => {
  const off = { ...desired, enabled: false };
  assert.equal(planNasWork(synced({ status: "DISABLED" }), off, now), "none");
  assert.equal(
    planNasWork(synced({ status: "DISABLED", errorCode: "nas_timeout" }), off, now),
    "apply",
  );
});

test("revoked linked accounts are rechecked every six hours without a write on every poll", () => {
  const account = synced({ linkedFingerprint: "a".repeat(64), status: "DISABLED" });
  const off = { ...desired, enabled: false };
  assert.equal(planNasWork(account, off, now), "none");
  assert.equal(planNasWork({ ...account, verifiedAt: minutes(-360) }, off, now), "refresh");
  assert.equal(planNasWork({ ...account, verifiedAt: null }, off, now), "refresh");
});

test("a held lease excludes other passes until it expires", () => {
  const leased = { leaseToken: randomUUID(), status: "APPLYING" as const };
  assert.equal(planNasWork(synced({ ...leased, leaseUntil: minutes(1) }), desired, now), "none");
  assert.equal(planNasWork(synced({ ...leased, leaseUntil: minutes(-1) }), desired, now), "apply");
});

test("failures back off for the same assignment, but a new assignment is tried at once", () => {
  const failed = synced({ status: "ERROR", errorCode: "nas_timeout", nextAttemptAt: minutes(5) });
  assert.equal(planNasWork(failed, desired, now), "none");
  assert.equal(planNasWork({ ...failed, nextAttemptAt: minutes(-1) }, desired, now), "apply");
  assert.equal(planNasWork(failed, { ...desired, tier: "MEMBER" }, now), "apply");
  assert.equal(planNasWork(failed, { ...desired, enabled: false }, now), "apply");
});
