import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits, hitsSoFar, overLimit, rateLimit } from "../src/lib/rate-limit.ts";
import { testDatabaseUrl } from "./test-database.ts";

// The shared limiter: a fixed window per subject in PostgreSQL, exact under concurrency.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
// Two clients stand in for two API replicas.
const other = createDb(databaseUrl.href);

try {
  const rule = rateLimit("test", 2, 60_000);
  assert.deepEqual(
    [
      await overLimit(db, rule, "a"),
      await overLimit(other, rule, "a"),
      await overLimit(db, rule, "a"),
      await overLimit(db, rule, "b"),
    ],
    [false, false, true, false],
    "replicas share one count per subject",
  );
  assert.equal(await hitsSoFar(db, rule, "a"), 3);
  assert.equal(await hitsSoFar(db, rule, "unknown"), 0);

  // The replica that was told "over" refuses from memory until that window ends: no write.
  assert.equal(await overLimit(db, rule, "a"), true);
  assert.equal(await hitsSoFar(db, rule, "a"), 3, "answered without the database");

  // A window that has passed starts over (seen from a replica that was not told "over").
  await db.rateLimitBucket.update({
    where: { key: "test:a" },
    data: { windowEnd: new Date(Date.now() - 1000) },
  });
  assert.equal(await hitsSoFar(db, rule, "a"), 0);
  assert.equal(await overLimit(other, rule, "a"), false);
  assert.equal(await hitsSoFar(db, rule, "a"), 1);

  // Concurrent hits are all counted: exactly `limit` pass.
  const burst = rateLimit("burst", 10, 60_000);
  const results = await Promise.all(
    Array.from({ length: 40 }, (_, index) => overLimit(index % 2 ? db : other, burst, "x")),
  );
  assert.equal(results.filter((limited) => !limited).length, 10);

  // A hit inside a transaction rolls back with it.
  const inTx = rateLimit("tx", 1, 60_000);
  await assert.rejects(
    db.$transaction(async (tx) => {
      await overLimit(tx, inTx, "y");
      throw new Error("rollback");
    }),
  );
  assert.equal(await hitsSoFar(db, inTx, "y"), 0);

  // Dropping the rows is only seen by a replica that forgets its own memory too.
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "test:" } } });
  forgetKnownLimits(db);
  assert.equal(await overLimit(db, rule, "a"), false, "a fresh window after the reset");

  // A long subject still fits the key.
  assert.equal(await overLimit(db, rule, "z".repeat(500)), false);
  console.log("rate limit passed");
} finally {
  await Promise.all([db.$disconnect(), other.$disconnect()]);
}
