import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { readConfig } from "../src/lib/config.ts";
import { enqueueInventory, processInventory } from "../src/features/inventory/jobs.ts";
import { InventoryError } from "../src/features/inventory/providers.ts";
import type { InventorySnapshot } from "../src/features/inventory/contracts.ts";
import { createApp } from "../src/app.ts";
import { sessionCookieName, sessionDigest } from "../src/lib/security.ts";
import { overviewSchema } from "../src/features/inventory/contracts.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "fixture-only-".repeat(4),
  SYNC_GITHUB_ORG: "example-org",
  SYNC_GITHUB_APP_ID: "1",
  SYNC_GITHUB_INSTALLATION_ID: "2",
  SYNC_GITHUB_PRIVATE_KEY_PEM: "fixture-only-not-used",
});
const signal = new AbortController().signal;
const snapshot = (login: string): InventorySnapshot => ({
  members: [{ id: "101", login, profileUrl: `https://github.com/${login}`, teams: ["research"] }],
});
try {
  await db.inventoryRun.deleteMany();
  await db.inventorySource.deleteMany();
  const usersBefore = await db.user.count();
  const identitiesBefore = await db.externalIdentity.count();
  const queued = await Promise.all(
    Array.from({ length: 8 }, () => enqueueInventory(db, config, "github")),
  );
  assert.ok(queued.every((result) => result.status === "queued"));
  assert.equal(await db.inventoryRun.count(), 1, "concurrent refreshes share one durable run");
  await processInventory(db, config, signal, async () => snapshot("first"));
  const first = await db.inventorySource.findUniqueOrThrow({ where: { provider: "github" } });
  assert.deepEqual(first.snapshot, snapshot("first"));
  assert.equal((await enqueueInventory(db, config, "github")).status, "cooldown");
  // A manual refresh is not held back by the next scheduled run, only by a one-minute gap.
  const refreshActor = randomUUID();
  assert.equal((await enqueueInventory(db, config, "github", refreshActor)).status, "cooldown");
  await db.inventoryRun.updateMany({ data: { createdAt: new Date(Date.now() - 120_000) } });
  assert.equal(
    (await enqueueInventory(db, config, "github", refreshActor)).status,
    "queued",
    "manual refresh runs before the next scheduled time",
  );
  await processInventory(db, config, signal, async () => snapshot("first"));
  await db.inventorySource.update({
    where: { provider: "github" },
    data: { nextAttemptAt: new Date(0) },
  });
  await enqueueInventory(db, config, "github");
  await processInventory(db, config, signal, async () => {
    throw new InventoryError("rate_limited", 600);
  });
  const retry = await db.inventoryRun.findFirstOrThrow({ where: { status: "queued" } });
  assert.ok(retry.availableAt.getTime() > Date.now() + 590_000);
  assert.deepEqual(
    (await db.inventorySource.findUniqueOrThrow({ where: { provider: "github" } })).snapshot,
    first.snapshot,
    "a failed refresh preserves the complete snapshot",
  );
  await db.inventoryRun.update({ where: { id: retry.id }, data: { availableAt: new Date(0) } });
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const old = processInventory(db, config, signal, async () => {
    await pending;
    return snapshot("obsolete");
  });
  // Wait for a real lease, not a wall-clock assumption.
  for (let count = 0; count < 100; count++) {
    const row = await db.inventoryRun.findUniqueOrThrow({ where: { id: retry.id } });
    if (row.status === "running") break;
    if (count === 99) throw new Error("Worker did not claim the fixture run");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(
    await processInventory(db, config, signal, async () => snapshot("duplicate")),
    false,
  );
  await db.inventoryRun.update({ where: { id: retry.id }, data: { leaseUntil: new Date(0) } });
  await processInventory(db, config, signal, async () => snapshot("current"));
  release!();
  await old;
  assert.deepEqual(
    (await db.inventorySource.findUniqueOrThrow({ where: { provider: "github" } })).snapshot,
    snapshot("current"),
    "expired leases cannot overwrite a newer completed run",
  );
  // A short outage retries after a minute, not a whole interval; a manual refresh may run the
  // waiting retry now, but not within a minute of the failure or against a provider limit.
  await db.inventorySource.update({
    where: { provider: "github" },
    data: { nextAttemptAt: new Date(0) },
  });
  assert.equal((await enqueueInventory(db, config, "github")).status, "queued");
  await processInventory(db, config, signal, async () => {
    throw new InventoryError("provider_unavailable");
  });
  const outage = await db.inventoryRun.findFirstOrThrow({ where: { status: "queued" } });
  const delay = outage.availableAt.getTime() - Date.now();
  assert.ok(delay > 50_000 && delay <= 60_000, `first retry after one minute, got ${delay}`);
  const backoffActor = randomUUID();
  assert.deepEqual(await enqueueInventory(db, config, "github"), {
    status: "queued",
    id: outage.id,
  });
  assert.equal(
    (await enqueueInventory(db, config, "github", backoffActor)).status,
    "cooldown",
    "the retry failed under a minute ago",
  );
  // Age every run past the manual-refresh gap, keeping the waiting retry the newest one.
  const ageRuns = async () => {
    const earlier = new Date(Date.now() - 120_000);
    const older = new Date(earlier.getTime() - 1000);
    await db.inventoryRun.updateMany({ data: { createdAt: older, updatedAt: older } });
    await db.inventoryRun.update({
      where: { id: outage.id },
      data: { createdAt: earlier, updatedAt: earlier },
    });
  };
  await ageRuns();
  assert.deepEqual(
    await enqueueInventory(db, config, "github", backoffActor),
    { status: "queued", id: outage.id },
    "manual refresh runs a waiting retry now instead of after its backoff",
  );
  assert.equal(await db.inventoryRun.count({ where: { status: "queued" } }), 1);
  assert.ok(
    (await db.inventoryRun.findUniqueOrThrow({ where: { id: outage.id } })).availableAt <=
      new Date(),
  );
  await processInventory(db, config, signal, async () => {
    throw new InventoryError("rate_limited", 600);
  });
  const limited = await db.inventoryRun.findUniqueOrThrow({ where: { id: outage.id } });
  assert.equal(limited.status, "queued");
  assert.ok(limited.availableAt.getTime() > Date.now() + 590_000, "rate-limit reset honoured");
  await ageRuns();
  assert.equal(
    (await enqueueInventory(db, config, "github", backoffActor)).status,
    "provider_cooldown",
  );
  await db.inventoryRun.update({ where: { id: outage.id }, data: { status: "failed" } });
  assert.equal(await db.user.count(), usersBefore);
  assert.equal(await db.externalIdentity.count(), identitiesBefore);
  const api = createApp({ db, config });
  for (const path of ["/api/v1/admin/sync", "/api/v1/admin/sync-jobs"])
    assert.equal((await api.request(path)).status, 403);
  assert.equal(
    (
      await api.request("/api/v1/admin/sync/github/refresh", {
        method: "POST",
        headers: { origin: "https://attacker.example" },
      })
    ).status,
    403,
  );
  const adminRole = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "Administrator" },
  });
  const admin = await db.user.create({
    data: {
      username: "inventory-fixture-admin",
      email: "inventory-fixture@example.invalid",
      displayName: "Inventory fixture",
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { roleId: adminRole.id } },
      sessions: {
        create: {
          tokenHash: sessionDigest("inventory-fixture-only"),
          authMethod: "INVITE",
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  try {
    const headers = {
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=inventory-fixture-only`,
      origin: config.PUBLIC_ORIGIN,
    };
    const overview = await api.request("/api/v1/admin/sync", { headers });
    assert.equal(overview.status, 200);
    assert.equal(overview.headers.get("cache-control"), "private, no-store");
    const body = overviewSchema.parse(await overview.json());
    assert.deepEqual(body.sources[0]?.snapshot, snapshot("current"));
    assert.equal(body.sources.length, 1);
    assert.equal(JSON.stringify(body).includes("fixture-only-not-used"), false);
    assert.equal((await api.request("/api/v1/admin/sync-jobs", { headers })).status, 200);
    assert.equal(
      (await api.request("/api/v1/admin/sync/cloudflare/refresh", { method: "POST", headers }))
        .status,
      400,
    );
    assert.equal(
      (await api.request("/api/v1/admin/sync/github/refresh", { method: "POST", headers })).status,
      429,
    );
    await db.userRole.deleteMany({ where: { userId: admin.id } });
    assert.equal((await api.request("/api/v1/admin/sync", { headers })).status, 403);
  } finally {
    await db.user.delete({ where: { id: admin.id } });
  }
  console.log(
    "Inventory persistence verified: concurrent deduplication, retry budget, retained snapshots, lease ownership and unchanged identities.",
  );
} finally {
  await db.$disconnect();
}
