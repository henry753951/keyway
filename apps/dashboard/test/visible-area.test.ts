import { expect, test } from "bun:test";
import { revealDelta, sameArea, visibleArea, withKeyboard } from "../src/lib/visible-area";

test("with no keyboard the whole fixed area is visible", () => {
  expect(visibleArea(844, 0, 844)).toEqual({ top: 0, height: 844, bottom: 0 });
});

test("a keyboard leaves the visible area above it, measured against the fixed area", () => {
  // iPhone: 844pt layout, keyboard plus accessory bar 380pt.
  expect(visibleArea(844, 0, 464)).toEqual({ top: 0, height: 464, bottom: 380 });
  // Safari panned the visual viewport down to reveal a field.
  expect(visibleArea(844, 120, 464)).toEqual({ top: 120, height: 464, bottom: 260 });
});

test("a stale offset after the keyboard closes does not lift a full-height viewport", () => {
  expect(visibleArea(844, 380, 844)).toEqual({ top: 0, height: 844, bottom: 0 });
  expect(visibleArea(844, 12, 843.6)).toEqual({ top: 0, height: 844, bottom: 0 });
});

test("offsets past the fixed area are clamped and values are whole pixels", () => {
  expect(visibleArea(844, 600, 464)).toEqual({ top: 600, height: 244, bottom: 0 });
  expect(visibleArea(844, -8, 463.7)).toEqual({ top: 0, height: 464, bottom: 380 });
  expect(visibleArea(0, 10, 10)).toEqual({ top: 0, height: 0, bottom: 0 });
});

test("a pinch zoom is not a keyboard: fixed panels keep the whole area", () => {
  expect(visibleArea(844, 200, 422, 2)).toEqual({ top: 0, height: 844, bottom: 0 });
  expect(visibleArea(844, 0, 464, 1.01)).toEqual({ top: 0, height: 464, bottom: 380 });
});

test("a predicted keyboard leaves the area above it, clamped to the screen", () => {
  expect(withKeyboard(844, 336)).toEqual({ top: 0, height: 508, bottom: 336 });
  expect(withKeyboard(844, 0)).toEqual({ top: 0, height: 844, bottom: 0 });
  expect(withKeyboard(300, 400.4)).toEqual({ top: 0, height: 0, bottom: 300 });
  expect(sameArea(null, withKeyboard(844, 0))).toBe(false);
  expect(sameArea(visibleArea(844, 0, 508), withKeyboard(844, 336))).toBe(true);
});

test("a field under the keyboard scrolls up into the sheet's visible part", () => {
  const view = { top: 120, bottom: 460 };
  // Already inside, with room: no scroll.
  expect(revealDelta({ top: 200, bottom: 244 }, view)).toBe(0);
  // Below the visible bottom: scroll down just enough, plus the margin.
  expect(revealDelta({ top: 500, bottom: 544 }, view)).toBe(100);
  // Above the top (scrolled past): scroll back up to it.
  expect(revealDelta({ top: 80, bottom: 124 }, view)).toBe(-56);
  // Taller than the view: its first line is enough, else bring its top in.
  expect(revealDelta({ top: 200, bottom: 900 }, view)).toBe(0);
  expect(revealDelta({ top: 600, bottom: 1300 }, view)).toBe(464);
});
