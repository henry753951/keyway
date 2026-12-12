/** The part of the fixed-position area a visitor can see, in CSS pixels from its top. */
export type VisibleArea = { top: number; height: number; bottom: number };

/**
 * Where the visual viewport (what is on screen above a software keyboard) sits inside the
 * area fixed elements are laid out in. `layoutHeight` is that area's own height, measured
 * from a fixed element rather than `window.innerHeight`, which some iOS versions shrink
 * with the keyboard while fixed elements still reach behind it.
 *
 * A pinch zoom (`scale` above 1) also shrinks the visual viewport; that is not a keyboard,
 * so the whole area counts as visible and fixed panels stay where the page put them.
 */
export function visibleArea(
  layoutHeight: number,
  offsetTop: number,
  height: number,
  scale = 1,
): VisibleArea {
  const layout = Math.max(0, Math.round(layoutHeight));
  if (scale > 1.05) return { top: 0, height: layout, bottom: 0 };
  // A visual viewport as tall as the layout cannot be offset: iOS sometimes leaves a stale
  // offsetTop after the keyboard closes.
  const full = height >= layout - 1;
  const top = full ? 0 : Math.min(Math.max(0, Math.round(offsetTop)), layout);
  const visible = Math.min(Math.max(0, Math.round(height)), layout - top);
  return { top, height: visible, bottom: layout - top - visible };
}

/** The area as it will be once a keyboard `keyboard` pixels tall is fully up (or 0: down). */
export function withKeyboard(layoutHeight: number, keyboard: number): VisibleArea {
  const layout = Math.max(0, Math.round(layoutHeight));
  const bottom = Math.min(Math.max(0, Math.round(keyboard)), layout);
  return { top: 0, height: layout - bottom, bottom };
}

export function sameArea(a: VisibleArea | null, b: VisibleArea) {
  return !!a && a.top === b.top && a.height === b.height && a.bottom === b.bottom;
}

/**
 * How far a scroller must scroll so a focused field sits inside `view` (the scroller's box,
 * cut by the visible area), with `margin` around it. Positive scrolls down. A field taller
 * than the view shows its top, where typing starts.
 */
export function revealDelta(
  field: { top: number; bottom: number },
  view: { top: number; bottom: number },
  margin = 16,
) {
  const room = view.bottom - view.top - 2 * margin;
  if (field.bottom - field.top > room) {
    // A tall field (a long textarea): its top line in view is enough.
    const topVisible = field.top >= view.top + margin && field.top <= view.bottom - margin - 24;
    return topVisible ? 0 : Math.round(field.top - view.top - margin);
  }
  if (field.top < view.top + margin) return Math.round(field.top - view.top - margin);
  if (field.bottom > view.bottom - margin) return Math.round(field.bottom - view.bottom + margin);
  return 0;
}
