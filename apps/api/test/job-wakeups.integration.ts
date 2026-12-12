// Background jobs: the delivery trigger wakes the jobs channel, and only one replica's listener
// holds a job's advisory lock at a time. Two listeners stand in for two replicas.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { ChangeListener, GATEWAY_CHANNEL } from "../src/lib/change-listener.ts";
import { createDb } from "../src/lib/db.ts";
import { JOBS_CHANNEL } from "../src/lib/schedule.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const logs: string[] = [];
const options = { minBackoffMs: 50, maxBackoffMs: 200, log: (line: string) => logs.push(line) };
const replicaA = new ChangeListener(databaseUrl.href, [GATEWAY_CHANNEL, JOBS_CHANNEL], options);
const replicaB = new ChangeListener(databaseUrl.href, [GATEWAY_CHANNEL, JOBS_CHANNEL], options);

async function until(check: () => boolean | Promise<boolean>, what: string) {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await pause(10);
  }
}

try {
  const triggers = await db.$queryRaw<{ name: string }[]>`
    SELECT t.tgname AS name FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND p.proname = 'jobs_notify' ORDER BY 1`;
  assert.deepEqual(
    triggers.map((row) => row.name),
    [
      "jobs_notify_delivery",
      "jobs_notify_nas",
      "jobs_notify_nas_connection",
      "jobs_notify_nas_insert",
    ],
  );

  replicaA.start();
  replicaB.start();
  await until(() => replicaA.listening && replicaB.listening, "both listeners");

  // A delivery row wakes the jobs channel's waiters at once, and only them.
  const jobsWakes: string[] = [];
  const gatewayWakes: string[] = [];
  const unsubscribeJobs = replicaB
    .changes(JOBS_CHANNEL)
    .subscribe("notification-delivery", () => jobsWakes.push("jobs"));
  const unsubscribeGateway = replicaB
    .changes(GATEWAY_CHANNEL)
    .subscribe("notification-delivery", () => gatewayWakes.push("gateway"));
  const suffix = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      username: `wake-${suffix}`,
      email: `wake-${suffix}@example.test`,
      displayName: `wake ${suffix}`,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  await db.notification.create({
    data: {
      recipientId: user.id,
      topic: "test",
      category: "test",
      subjectType: "test",
      subjectId: suffix,
      url: "/",
      dedupeKey: `wake-test:${suffix}`,
      deliveries: { create: { channel: "PUSH" } },
    },
  });
  await until(() => jobsWakes.length > 0, "the delivery wake-up");
  assert.deepEqual(gatewayWakes, [], "the gateway channel does not wake a jobs topic");
  unsubscribeJobs();
  unsubscribeGateway();

  // One replica holds a job's lock; the other is refused until the holder lets go.
  const key = `job:wake-test-${suffix}`;
  assert.equal(await replicaA.hold(key), true, "the first replica takes the lock");
  assert.equal(await replicaB.hold(key), false, "the second replica is refused");
  assert.equal(await replicaA.hold(key), true, "the holder keeps it");
  await replicaA.release(key);
  assert.equal(await replicaB.hold(key), true, "released: the other replica takes it");
  await replicaB.release(key);

  // A holder that stops (its session ends) frees the lock for the other replica.
  assert.equal(await replicaA.hold(key), true);
  assert.equal(await replicaB.hold(key), false);
  await replicaA.stop();
  assert.equal(replicaA.listening, false);
  assert.equal(await replicaA.hold(key), null, "a stopped listener cannot tell");
  await until(async () => (await replicaB.hold(key)) === true, "the lock to pass on");
  await replicaB.release(key);
  console.log(`job wake-up and lock checks passed (${logs.length} listener log lines)`);
} finally {
  await replicaA.stop();
  await replicaB.stop();
  await db.$disconnect();
}
