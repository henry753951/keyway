import { expect, test } from "bun:test";
import { holdDuration, holdStep, initialHold } from "../src/lib/hold";

test("press and hold confirms only after the full second; an early release cancels", () => {
  const held = holdStep(initialHold, { type: "press", at: 0 });
  expect(held.phase).toBe("holding");
  expect(holdStep(held, { type: "elapse", at: holdDuration - 50 })).toEqual(held);
  expect(holdStep(held, { type: "release", at: 400 })).toEqual({
    ...initialHold,
    releasedEarly: true,
  });
  const done = holdStep(held, { type: "elapse", at: holdDuration });
  expect(done.phase).toBe("confirmed");
  expect(holdStep(done, { type: "release", at: holdDuration + 1 })).toBe(done);
  expect(holdStep(done, { type: "reset" })).toEqual(initialHold);
});
