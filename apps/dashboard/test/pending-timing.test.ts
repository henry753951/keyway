import { expect, test } from "bun:test";
import {
  createIntentGate,
  createPendingGate,
  INTENT_HOVER_MS,
  LOADING_DELAY_MS,
  LOADING_MIN_MS,
  placeholderVisible,
} from "../src/lib/pending";

/** A manual clock: timers fire when the test advances time. */
function clock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const id = nextId++;
      timers.set(id, { at: now + ms, run });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer(id: ReturnType<typeof setTimeout>) {
      timers.delete(id as unknown as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
      }
    },
  };
}

test("a load that ends within 300 ms never shows a placeholder", () => {
  const time = clock();
  const phases: string[] = [];
  const gate = createPendingGate({
    onChange: (phase) => phases.push(phase),
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
    now: time.now,
  });
  gate.set(true);
  time.advance(LOADING_DELAY_MS - 1);
  gate.set(false);
  time.advance(LOADING_DELAY_MS);
  expect(phases).toEqual(["waiting", "idle"]);
  expect(phases.some(placeholderVisible)).toBe(false);
});

test("a placeholder that appears stays at least 300 ms, then goes", () => {
  const time = clock();
  const phases: string[] = [];
  const gate = createPendingGate({
    onChange: (phase) => phases.push(phase),
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
    now: time.now,
  });
  gate.set(true);
  time.advance(LOADING_DELAY_MS);
  expect(phases.at(-1)).toBe("shown");
  time.advance(100);
  gate.set(false);
  expect(phases.at(-1)).toBe("holding");
  time.advance(LOADING_MIN_MS - 100);
  expect(phases.at(-1)).toBe("idle");
});

test("a hover prefetches once after 80 ms; a press fires it at once", () => {
  const time = clock();
  let runs = 0;
  const gate = createIntentGate(() => runs++, {
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
  });
  gate.hover();
  time.advance(INTENT_HOVER_MS - 1);
  expect(runs).toBe(0);
  time.advance(1);
  expect(runs).toBe(1);
  gate.press();
  expect(runs).toBe(1);
  gate.leave();
  gate.press();
  expect(runs).toBe(2);
});
