import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { every } from "../src/lib/schedule.ts";

test("a job never overlaps itself and a wake during a run triggers exactly one more", async () => {
  let active = 0;
  let peak = 0;
  let runs = 0;
  let release = () => {};
  const job = every("test job", 60_000, async () => {
    runs++;
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => (release = resolve));
    active--;
  });
  await sleep(5);
  assert.equal(runs, 1);
  job.wake();
  job.wake();
  job.wake();
  release();
  await sleep(5);
  assert.equal(runs, 2, "wakes while running coalesce into one follow-up run");
  release();
  await sleep(5);
  assert.equal(runs, 2, "then it waits for the interval");
  assert.equal(peak, 1);
  await job.stop();
});

test("stop waits for the run in progress and prevents later runs", async () => {
  let finished = false;
  let runs = 0;
  const job = every(
    "test job",
    1,
    async () => {
      runs++;
      await sleep(20);
      finished = true;
    },
    { initialDelayMs: 0 },
  );
  await sleep(5);
  await job.stop();
  assert.equal(finished, true);
  const after = runs;
  job.wake();
  await sleep(10);
  assert.equal(runs, after);
});

test("a failing run is logged without its message and the job keeps running", async (t) => {
  const written: string[] = [];
  t.mock.method(process.stderr, "write", (chunk: string) => {
    written.push(chunk);
    return true;
  });
  let runs = 0;
  const job = every("test job", 1, async () => {
    runs++;
    throw new TypeError("secret upstream detail");
  });
  await sleep(20);
  await job.stop();
  assert.ok(runs >= 2);
  assert.ok(written.every((line) => !line.includes("secret")));
  assert.ok(written.some((line) => line.includes("test job failed (TypeError)")));
});

/** A ChangeSource the test drives: `notify(topic)` and `setListening(up)` (which wakes all). */
function fakeChanges() {
  const subscribers = new Set<{ topic: string; wake: () => void }>();
  let up = true;
  return {
    get listening() {
      return up;
    },
    subscribe(topic: string, wake: () => void) {
      const entry = { topic, wake };
      subscribers.add(entry);
      return () => subscribers.delete(entry);
    },
    notify(topic: string) {
      for (const entry of subscribers) if (entry.topic === topic) entry.wake();
    },
    setListening(listening: boolean) {
      up = listening;
      for (const entry of subscribers) entry.wake();
    },
    get subscribers() {
      return subscribers.size;
    },
  };
}

test("a locked job runs only while this process holds its lock, and runs when it cannot tell", async () => {
  let answer: boolean | null = false;
  const asked: string[] = [];
  const released: string[] = [];
  let runs = 0;
  const job = every(
    "locked job",
    60_000,
    async () => {
      runs++;
    },
    {
      locks: {
        async hold(key) {
          asked.push(key);
          return answer;
        },
        async release(key) {
          released.push(key);
        },
      },
    },
  );
  await sleep(5);
  assert.equal(runs, 0, "another replica holds it: skipped");
  assert.deepEqual(asked, ["job:locked job"]);
  answer = true;
  job.wake();
  await sleep(5);
  assert.equal(runs, 1);
  answer = null;
  job.wake();
  await sleep(5);
  assert.equal(runs, 2, "the connection is down: run as without a lock");
  await job.stop();
  assert.deepEqual(released, ["job:locked job"], "stopping lets the lock go");
});

test("a replica without the lock asks again at the takeover retry, not the job's interval", async () => {
  let holder = false;
  let asked = 0;
  let runs = 0;
  const job = every(
    "hourly job",
    3_600_000,
    async () => {
      runs++;
    },
    {
      takeoverRetryMs: 10,
      locks: {
        async hold() {
          asked++;
          return holder;
        },
        async release() {},
      },
    },
  );
  await sleep(45);
  assert.equal(runs, 0, "another replica holds it");
  assert.ok(asked >= 3, `it keeps asking (asked ${asked})`);
  holder = true;
  await sleep(20);
  assert.equal(runs, 1, "the holder died: it takes over and runs once");
  const settled = asked;
  await sleep(40);
  assert.equal(asked, settled, "as the holder it waits the job's interval");
  assert.equal(runs, 1);
  await job.stop();
});

test("a job on a topic wakes on its notification and polls only as a safety net", async () => {
  const changes = fakeChanges();
  let runs = 0;
  const job = every(
    "topic job",
    60_000,
    async () => {
      runs++;
    },
    { wakeOn: { changes, topic: "mine", pollMs: 15 } },
  );
  await sleep(5);
  assert.equal(runs, 1, "first run at start");
  await sleep(40);
  assert.equal(runs, 1, "listening: no poll before the long interval");
  changes.notify("other");
  await sleep(5);
  assert.equal(runs, 1, "another topic does not wake it");
  changes.notify("mine");
  await sleep(5);
  assert.equal(runs, 2, "its topic does");
  changes.setListening(false);
  await sleep(60);
  assert.ok(runs >= 4, `the listener is down: it polls every pollMs (ran ${runs})`);
  changes.setListening(true);
  await sleep(5);
  const settled = runs;
  await sleep(40);
  assert.equal(runs, settled, "back to the long interval once listening");
  await job.stop();
  assert.equal(changes.subscribers, 0, "stopping unsubscribes");
});
