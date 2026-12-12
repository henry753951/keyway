import assert from "node:assert/strict";
import { test } from "node:test";
import { overLimit, rateLimit, takeHit } from "../src/lib/rate-limit.ts";
import type { Db } from "../src/lib/db.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

/** A client over the in-memory buckets that counts the statements reaching "the database". */
function fakeClient(withTransactions: boolean) {
  const buckets = fakeRateLimitBuckets();
  const client = {
    statements: 0,
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      client.statements++;
      return buckets(strings, ...values) ?? [];
    },
    ...(withTransactions && { $transaction: async () => undefined }),
  };
  return client;
}

test("a subject over its limit is refused from memory until the shared window ends", async () => {
  const client = fakeClient(true);
  const db = client as unknown as Db;
  const rule = rateLimit("test-known-limited", 2, 60_000);
  assert.equal(await overLimit(db, rule, "a"), false);
  assert.equal(await overLimit(db, rule, "a"), false);
  assert.equal(await overLimit(db, rule, "a"), true, "the database says over");
  assert.equal(client.statements, 3);
  for (let hit = 0; hit < 20; hit++) assert.equal(await overLimit(db, rule, "a"), true);
  assert.equal(client.statements, 3, "a flood costs no further writes");
  assert.equal(await overLimit(db, rule, "b"), false, "other subjects still count");
  assert.equal(client.statements, 4);
});

test("the refusal from memory reports the window's end", async () => {
  const client = fakeClient(true);
  const db = client as unknown as Db;
  const rule = rateLimit("test-window-report", 0, 60_000);
  const first = await takeHit(db, rule, "a");
  const again = await takeHit(db, rule, "a");
  assert.equal(again.over, true);
  assert.equal(again.windowEnd.getTime(), first.windowEnd.getTime(), "the same window");
  assert.equal(client.statements, 1);
});

test("inside a transaction every hit reaches the database (it may roll back)", async () => {
  const client = fakeClient(false);
  const tx = client as unknown as Db;
  const rule = rateLimit("test-in-transaction", 1, 60_000);
  for (let hit = 0; hit < 5; hit++) await overLimit(tx, rule, "a");
  assert.equal(client.statements, 5);
});

test("a window that ended counts again in the database", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const client = fakeClient(true);
  const db = client as unknown as Db;
  const rule = rateLimit("test-window-end", 1, 2_000);
  assert.equal(await overLimit(db, rule, "a"), false);
  assert.equal(await overLimit(db, rule, "a"), true);
  assert.equal(await overLimit(db, rule, "a"), true);
  assert.equal(client.statements, 2);
  t.mock.timers.tick(2_000);
  assert.equal(await overLimit(db, rule, "a"), false, "a new window");
  assert.equal(client.statements, 3);
});
