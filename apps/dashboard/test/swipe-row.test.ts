import { expect, test } from "bun:test";
import { settle, tapIntent } from "../src/components/swipe-row";

test("a swipe past the full point commits the delete; a hard fling past the buttons does too", () => {
  expect(settle({ offset: -300, velocity: 0, open: 176, full: 250 })).toBe("commit");
  expect(settle({ offset: -200, velocity: -2000, open: 176, full: 400 })).toBe("commit");
});

test("a partial swipe stays open past half the buttons or on a left fling, else closes", () => {
  expect(settle({ offset: -100, velocity: 0, open: 176, full: 400 })).toBe("open");
  expect(settle({ offset: -40, velocity: -400, open: 176, full: 400 })).toBe("open");
  expect(settle({ offset: -40, velocity: 0, open: 176, full: 400 })).toBe("closed");
  expect(settle({ offset: -120, velocity: 400, open: 176, full: 400 })).toBe("closed");
});

test("a click after a swipe is swallowed; on an open row only its buttons act", () => {
  expect(tapIntent({ moved: true, open: false, selecting: false, onAction: false })).toBe(
    "swallow",
  );
  expect(tapIntent({ moved: false, open: true, selecting: false, onAction: false })).toBe("close");
  expect(tapIntent({ moved: false, open: true, selecting: false, onAction: true })).toBe("pass");
  expect(tapIntent({ moved: false, open: false, selecting: true, onAction: false })).toBe("select");
  expect(tapIntent({ moved: false, open: false, selecting: false, onAction: false })).toBe("pass");
});
