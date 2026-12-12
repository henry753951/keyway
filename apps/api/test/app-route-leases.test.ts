import assert from "node:assert/strict";
import { test } from "node:test";
import { leaseColumns, TEMPORARY_LEASE_MS } from "../src/features/app-routes/leases.ts";
import { appRouteInputSchema, updateAppRouteSchema } from "../src/features/app-routes/contracts.ts";

const now = new Date("2026-11-29T10:00:00Z");

test("a temporary lease expires two minutes after creation; a service lease never does", () => {
  assert.deepEqual(leaseColumns("temporary", "lab-mac", now), {
    leaseKind: "TEMPORARY",
    leaseExpiresAt: new Date(now.getTime() + TEMPORARY_LEASE_MS),
    lastSeenAt: now,
    leaseDevice: "lab-mac",
  });
  assert.equal(TEMPORARY_LEASE_MS, 120_000);
  assert.deepEqual(leaseColumns("service", undefined, now), {
    leaseKind: "SERVICE",
    leaseExpiresAt: null,
    lastSeenAt: now,
    leaseDevice: null,
  });
  assert.deepEqual(leaseColumns(undefined, "ignored", now), {});
});

test("a lease is chosen at creation and cannot be changed by an update", () => {
  const base = {
    name: "x",
    hostnameLabel: "x",
    upstream: { scheme: "http", host: "10.0.0.1", port: 80, insecure: false },
    enabled: true,
    accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
  };
  assert.equal(appRouteInputSchema.safeParse({ ...base, lease: "temporary" }).success, true);
  assert.equal(appRouteInputSchema.safeParse({ ...base, lease: "forever" }).success, false);
  assert.equal(
    appRouteInputSchema.safeParse({ ...base, lease: "service", leaseDevice: "x".repeat(121) })
      .success,
    false,
  );
  assert.equal(
    updateAppRouteSchema.safeParse({ expectedRevision: 1, lease: "service" }).success,
    false,
  );
});
