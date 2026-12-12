// Waiting agent streams wake on PostgreSQL notifications from the gateway triggers, and still
// converge by polling while the listener is down.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { createDb } from "../src/lib/db.ts";
import { ChangeListener } from "../src/lib/change-listener.ts";
import { currentGeneration } from "../src/features/gateway/access-state.ts";
import { GenerationWatcher } from "../src/features/gateway/signed-stream.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const logs: string[] = [];
const changes = new ChangeListener(databaseUrl.href, undefined, {
  minBackoffMs: 50,
  maxBackoffMs: 200,
  log: (line) => logs.push(line),
});

async function until(check: () => boolean | Promise<boolean>, what: string) {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await pause(10);
  }
}
const bump = () => db.$executeRaw`UPDATE "Role" SET "key" = "key" WHERE false`;
const latestConfig = async () =>
  (await db.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } }))?.version ?? 0;

try {
  const triggers = await db.$queryRaw<{ name: string }[]>`
    SELECT t.tgname AS name FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND p.proname = 'gateway_notify' ORDER BY 1`;
  assert.deepEqual(
    triggers.map((row) => row.name),
    ["gateway_notify_access", "gateway_notify_config", "gateway_notify_probe"],
  );

  changes.start();
  await until(() => changes.listening, "the listener");
  // Only a notification can wake these in time: their polls are a minute apart.
  const access = new GenerationWatcher(() => currentGeneration(db), 60_000, {
    changes,
    topic: "access",
    fallbackMs: 60_000,
  });
  const config = new GenerationWatcher(latestConfig, 60_000, {
    changes,
    topic: "config",
    fallbackMs: 60_000,
  });

  let before = await currentGeneration(db);
  let waiting = access.wait(before, 10_000);
  await pause(20);
  let started = Date.now();
  await bump();
  assert.ok((await waiting) > before, "the bump woke the access waiter");
  const accessMs = Date.now() - started;
  assert.ok(accessMs < 500, `woken in ${accessMs} ms`);

  const version = await latestConfig();
  const configWaiting = config.wait(version, 10_000);
  await pause(20);
  started = Date.now();
  await db.gatewayConfigVersion.create({ data: { body: "{}", signature: "test" } });
  assert.equal(await configWaiting, version + 1);
  const configMs = Date.now() - started;
  assert.ok(configMs < 500, `config woken in ${configMs} ms`);

  // Listener down: a watcher with a short poll still sees the change.
  await changes.stop();
  assert.equal(changes.listening, false);
  const polling = new GenerationWatcher(() => currentGeneration(db), 50, {
    changes,
    topic: "access",
    fallbackMs: 60_000,
  });
  before = await currentGeneration(db);
  waiting = polling.wait(before, 10_000);
  await bump();
  started = Date.now();
  assert.ok((await waiting) > before, "the poll found the bump without the listener");
  assert.ok(Date.now() - started < 1_000);

  // A killed connection comes back by itself, and notifications work again.
  changes.start();
  await until(() => changes.listening, "the listener to start again");
  await db.$queryRaw`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE application_name = 'keyway-change-listener'`;
  await until(() => !changes.listening, "the listener to notice the lost connection");
  await until(() => changes.listening, "the listener to reconnect");
  assert.ok(logs.some((line) => line.includes("lost its connection")));
  assert.ok(logs.some((line) => line.includes("is back")));
  before = await currentGeneration(db);
  waiting = access.wait(before, 10_000);
  await pause(20);
  started = Date.now();
  await bump();
  assert.ok((await waiting) > before, "woken again after the reconnect");
  assert.ok(Date.now() - started < 500);

  console.log(`notify wakes a waiter in ${accessMs} ms (config ${configMs} ms)`);
} finally {
  await changes.stop();
  await db.$disconnect();
}
