import {
  revealDelta,
  sameArea,
  visibleArea,
  withKeyboard,
  type VisibleArea,
} from "./visible-area.js";

/**
 * Keeps the visible screen above a software keyboard on <html> as CSS variables, so sheets
 * and dialogs ride on the keyboard without React state (nothing re-renders or re-mounts):
 *
 * - `--dialog-viewport-top`: where the visible area starts in the fixed-position area.
 * - `--dialog-viewport-height`: its height.
 * - `--dialog-viewport-bottom`: what the keyboard (with its accessory or autofill bar) covers.
 *
 * Elements ease to new values with `--keyboard-duration` / `--keyboard-ease` (keyboard.css),
 * the iOS keyboard's own curve. iOS reports a new visual viewport only once the keyboard has
 * moved, so a field losing focus starts the sheet down with the keyboard, and a field gaining
 * focus starts it up by the keyboard's last height; the measurement then confirms or corrects.
 * The focused field is revealed inside its dialog's scroller, and the locked page behind a
 * dialog is held still.
 */

/**
 * Inline style that eases `properties` with the keyboard (keyboard.css): for elements whose
 * position or size reads the `--dialog-viewport-*` variables.
 */
export function keyboardTransition(properties: string) {
  return {
    transitionProperty: properties,
    transitionDuration: "var(--keyboard-duration, 0s)",
    transitionTimingFunction: "var(--keyboard-ease, ease)",
  };
}

/** UIKit's keyboard animation: 0.25 s, curve 7. Keep in step with keyboard.css. */
const KEYBOARD_MS = 250;

let users = 0;
let stop: (() => void) | null = null;

/** Starts tracking (once for any number of callers); the returned function releases it. */
export function retainKeyboardViewport(): () => void {
  if (typeof window === "undefined" || !document.body) return () => {};
  users += 1;
  if (users === 1) stop = start();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users -= 1;
    if (users === 0) {
      stop?.();
      stop = null;
    }
  };
}

const textTypes =
  /^(?:text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/;

/** Fields that bring up a software keyboard. */
export function isTextField(element: Element | null): element is HTMLElement {
  // By tag name, not `instanceof`: an element from another realm (an iframe, a test DOM) counts.
  if (!element || !("isContentEditable" in element)) return false;
  const field = element as HTMLElement;
  if (field.isContentEditable || field.tagName === "TEXTAREA") return true;
  if (field.tagName === "SELECT") return true; // iOS swaps the keyboard for a picker
  return field.tagName === "INPUT" && textTypes.test((field as HTMLInputElement).type || "text");
}

function scrollerOf(field: HTMLElement, dialog: Element) {
  for (let node = field.parentElement; node && dialog.contains(node); node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    if (node === dialog) break;
  }
  return null;
}

function start() {
  const root = document.documentElement;
  const visual = window.visualViewport;
  // Test DOMs may have no matchMedia: no prediction, no smooth reveal.
  const query = (media: string) => window.matchMedia?.(media) ?? { matches: false };
  const coarse = query("(pointer: coarse)");
  const reduced = query("(prefers-reduced-motion: reduce)");
  // A hidden fixed element: its box is exactly the area `position: fixed` resolves against.
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none";
  document.body.append(probe);

  let applied: VisibleArea | null = null;
  /** The keyboard's last measured height, to predict the next opening. */
  let keyboard = 0;
  /**
   * A predicted area waiting for the visual viewport to confirm it, until `until`. A closing
   * keyboard gets longer: with no field focused it cannot stay up, iOS just reports it late.
   */
  let predicted: { area: VisibleArea; until: number } | null = null;
  /** Until then the keyboard is moving: visual viewport scroll jitter is not a new position. */
  let movingUntil = 0;
  let frame = 0;
  let later = 0;
  let revealTimer = 0;
  /** The locked page's scroll position while a dialog field has focus. */
  let heldScroll: number | null = null;

  const layoutHeight = () => probe.getBoundingClientRect().height || window.innerHeight;
  const measure = () =>
    visibleArea(
      layoutHeight(),
      visual?.offsetTop ?? 0,
      visual?.height ?? window.innerHeight,
      visual?.scale ?? 1,
    );

  function write(next: VisibleArea) {
    if (sameArea(applied, next)) return;
    if (!applied || applied.height !== next.height) movingUntil = performance.now() + KEYBOARD_MS;
    applied = next;
    root.style.setProperty("--dialog-viewport-top", `${next.top}px`);
    root.style.setProperty("--dialog-viewport-height", `${next.height}px`);
    root.style.setProperty("--dialog-viewport-bottom", `${next.bottom}px`);
    if (next.bottom > 0) root.dataset.keyboard = "";
    else delete root.dataset.keyboard;
    scheduleReveal(KEYBOARD_MS + 20);
  }

  function readLater(delay: number) {
    window.clearTimeout(later);
    later = window.setTimeout(read, Math.max(0, delay));
  }

  function read() {
    const now = performance.now();
    const next = measure();
    if (predicted) {
      // Only the prediction's own end state confirms it; anything in between is the keyboard
      // still moving. Past its animation, the measurement wins.
      if (!sameArea(predicted.area, next) && now < predicted.until) {
        readLater(predicted.until + 30 - now);
        return;
      }
      predicted = null;
    } else if (applied && now < movingUntil && next.height === applied.height) {
      // Same height, new offset: iOS panning while the keyboard animates. Look again after.
      readLater(movingUntil + 30 - now);
      return;
    }
    if (next.top === 0 && next.bottom > 0) keyboard = next.bottom;
    write(next);
  }

  function update() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(read);
  }

  function predict(area: VisibleArea, patience: number) {
    predicted = { area, until: performance.now() + patience };
    write(area);
    readLater(patience + 30);
  }

  function reveal() {
    const field = document.activeElement;
    if (!isTextField(field) || !applied) return;
    const dialog = field.closest('[role="dialog"], [role="alertdialog"]');
    if (!dialog) return;
    const scroller = scrollerOf(field, dialog);
    if (!scroller) return;
    const box = scroller.getBoundingClientRect();
    const view = {
      top: Math.max(box.top, applied.top),
      bottom: Math.min(box.bottom, applied.top + applied.height),
    };
    if (view.bottom - view.top < 48) return;
    const delta = revealDelta(field.getBoundingClientRect(), view);
    if (delta) scroller.scrollBy({ top: delta, behavior: reduced.matches ? "auto" : "smooth" });
  }

  function scheduleReveal(delay: number) {
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(reveal, delay);
  }

  function onFocusIn(event: FocusEvent) {
    const field = event.target as Element | null;
    if (!isTextField(field)) return;
    const inDialog = !!field.closest('[role="dialog"], [role="alertdialog"]');
    heldScroll =
      inDialog && document.body.hasAttribute("data-scroll-locked") ? window.scrollY : null;
    if (applied && applied.bottom === 0 && keyboard > 0 && coarse.matches) {
      predict(withKeyboard(layoutHeight(), keyboard), KEYBOARD_MS);
    } else {
      // Moving between fields with the keyboard up: reveal once the browser settles.
      scheduleReveal(60);
    }
  }

  function onFocusOut() {
    // The next focus lands in the same task; look once it has.
    requestAnimationFrame(() => {
      if (isTextField(document.activeElement)) return;
      heldScroll = null;
      if (applied && applied.bottom > 0 && keyboard > 0 && coarse.matches)
        predict(withKeyboard(layoutHeight(), 0), 1000);
    });
  }

  function onScroll() {
    // iOS scrolls the page to bring a focused field above the keyboard even while a dialog
    // locks it; the dialog reveals the field itself, so the page behind stays put.
    if (heldScroll === null || !document.body.hasAttribute("data-scroll-locked")) return;
    if (Math.abs(window.scrollY - heldScroll) < 1) return;
    window.scrollTo(window.scrollX, heldScroll);
  }

  read();
  visual?.addEventListener("resize", update);
  visual?.addEventListener("scroll", update);
  window.addEventListener("resize", update);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(later);
    window.clearTimeout(revealTimer);
    visual?.removeEventListener("resize", update);
    visual?.removeEventListener("scroll", update);
    window.removeEventListener("resize", update);
    window.removeEventListener("scroll", onScroll);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    probe.remove();
    for (const name of ["top", "height", "bottom"])
      root.style.removeProperty(`--dialog-viewport-${name}`);
    delete root.dataset.keyboard;
  };
}
