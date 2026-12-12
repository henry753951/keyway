import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { GenerationWatcher } from "../src/features/gateway/signed-stream.ts";

test("waiting requests share one generation reader that stops when none wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let generation = 3,
    reads = 0;
  const watcher = new GenerationWatcher(async () => {
    reads++;
    return generation;
  }, 10);
  const waits = Array.from({ length: 20 }, () => watcher.wait(3, 5_000));
  for (let tick = 1; tick <= 5; tick++) {
    t.mock.timers.tick(10);
    await Promise.resolve();
    assert.equal(reads, tick, "one read per interval for all waiters");
  }
  generation = 4;
  t.mock.timers.tick(10);
  assert.deepEqual(await Promise.all(waits), Array(20).fill(4));
  assert.equal(watcher.waiting, 0);
  const idle = reads;
  t.mock.timers.tick(50);
  assert.equal(reads, idle, "no reads while nobody waits");
});

test("a waiter ends at its timeout or abort with the latest generation, and sees read errors", async () => {
  let generation = 7;
  let fail = false;
  const watcher = new GenerationWatcher(async () => {
    if (fail) throw new Error("database unavailable");
    return generation;
  }, 5);
  assert.equal(await watcher.wait(7, 30), 7, "unchanged at the deadline");
  const controller = new AbortController();
  const aborted = watcher.wait(7, 5_000, controller.signal);
  controller.abort();
  assert.equal(await aborted, 7);
  assert.equal(await watcher.wait(7, 5_000, controller.signal), 7, "already aborted");
  assert.equal(await watcher.wait(6, 5_000), 7, "an older `after` resolves on the first read");
  fail = true;
  await assert.rejects(watcher.wait(7, 5_000), /database unavailable/);
  assert.equal(watcher.waiting, 0);
  fail = false;
  generation = 8;
  assert.equal(await watcher.wait(7, 5_000), 8, "the reader restarts after a failure");
});

/** A listener under the test's control: `listening` and notifications are set by hand. */
function fakeChanges() {
  const wakes = new Map<string, Set<() => void>>();
  return {
    listening: true,
    subscribe(topic: string, wake: () => void) {
      const set = wakes.get(topic) ?? new Set();
      wakes.set(topic, set.add(wake));
      return () => set.delete(wake);
    },
    notify(topic: string) {
      for (const wake of wakes.get(topic) ?? []) wake();
    },
  };
}

test("a notification wakes waiters at once; the safety read is slow while listening", async () => {
  let generation = 1,
    reads = 0;
  const changes = fakeChanges();
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      return generation;
    },
    5,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  const waiting = watcher.wait(1, 5_000);
  await pause(60);
  assert.equal(reads, 0, "no polling at the short interval while notifications arrive");
  generation = 2;
  changes.notify("config");
  await pause(20);
  assert.equal(reads, 0, "another topic does not wake this watcher");
  const started = Date.now();
  changes.notify("access");
  assert.equal(await waiting, 2);
  assert.ok(Date.now() - started < 50, "woken by the notification, not a timer");
  assert.equal(reads, 1);
});

test("a notification just before the wait still wakes it, and one during a read rereads", async () => {
  let generation = 1,
    reads = 0;
  let release: () => void = () => undefined;
  const changes = fakeChanges();
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      const seen = generation;
      if (reads === 1) await new Promise<void>((resolve) => (release = resolve));
      return seen;
    },
    5,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  // The caller read 1; the change committed and notified before it started waiting.
  generation = 2;
  changes.notify("access");
  const first = watcher.wait(1, 5_000);
  await pause(10);
  assert.equal(reads, 1, "read at once for the notification nobody waited for");
  // A change commits while that read (which saw 2) is still in flight.
  generation = 3;
  changes.notify("access");
  release();
  assert.equal(await first, 2);
  const second = watcher.wait(2, 5_000);
  assert.equal(await second, 3, "the notification during the read was not lost");
  assert.ok(reads <= 3);
});

test("while the listener is down the watcher polls at the short interval", async () => {
  let generation = 1,
    reads = 0;
  const changes = fakeChanges();
  changes.listening = false;
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      return generation;
    },
    10,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  const waiting = watcher.wait(1, 5_000);
  await pause(55);
  assert.ok(reads >= 2, `polled without notifications, saw ${reads}`);
  generation = 2;
  const started = Date.now();
  assert.equal(await waiting, 2);
  assert.ok(Date.now() - started < 100);
});
