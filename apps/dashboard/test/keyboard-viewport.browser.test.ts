import { expect, test } from "bun:test";
import { chrome, runFixture, source } from "./browser-fixture";

/**
 * The keyboard tracker in a real browser. Desktop Chrome has no software keyboard, so the
 * fixture stands in for iOS: a phone pointer, and a visual viewport whose height and offset
 * it sets, announcing changes the way Safari does (late, once).
 */
test.skipIf(!chrome)(
  "sheets ride the software keyboard: predicted on focus and blur, eased, jitter ignored",
  async () => {
    const results = await runFixture(
      `
const realMatch = window.matchMedia.bind(window);
window.matchMedia = (query) =>
  query === "(pointer: coarse)" ? { matches: true, media: query, addEventListener() {}, removeEventListener() {} } : realMatch(query);
const { keyboardTransition, retainKeyboardViewport } = await import(${source("lib/keyboard-viewport.ts")});

const vv = window.visualViewport;
let keyboard = 0, offset = 0, scale = 1;
Object.defineProperty(vv, "height", { configurable: true, get: () => innerHeight - keyboard });
Object.defineProperty(vv, "offsetTop", { configurable: true, get: () => offset });
Object.defineProperty(vv, "scale", { configurable: true, get: () => scale });
const report = () => vv.dispatchEvent(new Event("resize"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const bottom = () => document.documentElement.style.getPropertyValue("--dialog-viewport-bottom");
const top = () => document.documentElement.style.getPropertyValue("--dialog-viewport-top");
const focus = (element) => {
  element.focus({ preventScroll: true });
  if (!document.hasFocus()) element.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
};
const blur = (element) => {
  element.blur();
  if (!document.hasFocus()) element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
};
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };

document.head.insertAdjacentHTML("beforeend", "<style>:root{--keyboard-duration:250ms;--keyboard-ease:cubic-bezier(0.38,0.7,0.125,1)}</style>");
document.body.style.height = "3000px";
document.body.insertAdjacentHTML("beforeend", \`
  <div role="dialog" id="sheet" style="position:fixed;left:0;right:0;bottom:var(--dialog-viewport-bottom,0px);max-height:calc(var(--dialog-viewport-height,100dvh) - 8px);display:flex;flex-direction:column;background:#fff">
    <div id="scroller" style="overflow-y:auto;min-height:0">
      <input id="name" style="display:block;height:44px">
      <div style="height:900px"></div>
      <input id="low" style="display:block;height:44px">
    </div>
  </div>\`);
const sheet = document.getElementById("sheet");
Object.assign(sheet.style, keyboardTransition("bottom, max-height"));
const name = document.getElementById("name");
const low = document.getElementById("low");
const scroller = document.getElementById("scroller");

const release = retainKeyboardViewport();
await frames();
check(bottom() === "0px" && top() === "0px", "starts with the whole screen visible: " + bottom());

// First opening: nothing to predict from; the visual viewport's report moves the sheet.
focus(name);
keyboard = 336; await sleep(60); report(); await frames();
check(bottom() === "336px", "the sheet sits on the keyboard: " + bottom());
const eased = sheet.getAnimations().find((animation) => animation.transitionProperty === "bottom");
check(eased && eased.effect.getTiming().duration === 250, "it eases with the keyboard's 250 ms");

// Safari pans the visual viewport while the keyboard animates: not a new position.
offset = 40; vv.dispatchEvent(new Event("scroll")); await frames();
check(top() === "0px", "pan jitter during the animation is ignored: " + top());
await sleep(320);
check(top() === "40px" && bottom() === "296px", "a pan that stays is taken once the keyboard is still: " + top() + " " + bottom());
offset = 0; vv.dispatchEvent(new Event("scroll")); await sleep(80);

// A field below the visible part is revealed inside the sheet; the page behind stays.
document.body.setAttribute("data-scroll-locked", "1");
focus(low);
window.scrollTo(0, 180); await frames();
check(Math.abs(scrollY) < 1, "the locked page does not scroll to the field: " + scrollY);
await sleep(700);
const field = low.getBoundingClientRect();
check(scroller.scrollTop > 0 && field.bottom <= innerHeight - 336 + 1, "the field scrolls into the sheet's visible part: " + scroller.scrollTop + " " + field.bottom);

// Closing: the sheet starts down on blur, before iOS reports it, and waits for the late report.
blur(low);
await frames();
check(bottom() === "0px", "blur starts the sheet down with the keyboard: " + bottom());
await sleep(500);
check(bottom() === "0px", "a late report does not lift it back: " + bottom());
keyboard = 0; report(); await sleep(100);
check(bottom() === "0px", "the report confirms the closed keyboard: " + bottom());

// Reopening: predicted from the last height at once.
focus(name);
check(bottom() === "336px", "focus starts the sheet up by the last keyboard height: " + bottom());
keyboard = 381; await sleep(40); report(); await frames();
check(bottom() === "336px", "an in-between report does not jerk it: " + bottom());
await sleep(350);
check(bottom() === "381px", "a taller keyboard (autofill bar) corrects it after the animation: " + bottom());

// Between fields the keyboard stays: no prediction.
focus(low); await frames();
check(bottom() === "381px", "moving between fields keeps the sheet up: " + bottom());

// A hardware keyboard: the prediction is withdrawn when no software keyboard appears.
blur(low); await frames(); keyboard = 0; report(); await sleep(1100);
focus(name);
check(bottom() === "381px", "predicted again on focus: " + bottom());
await sleep(450);
check(bottom() === "0px", "no keyboard came: the sheet returns: " + bottom());
blur(name); await sleep(50);

// Pinch zoom is not a keyboard.
scale = 2; keyboard = 400; report(); await sleep(80);
check(bottom() === "0px", "pinch zoom leaves fixed panels alone: " + bottom());
scale = 1; keyboard = 0; report(); await sleep(80);

release();
check(bottom() === "" && !document.documentElement.hasAttribute("data-keyboard"), "release removes the variables");
document.body.dataset.result = failures.length ? failures.join(" | ") : "PASS";
`,
      ["390,844"],
    );
    expect(results).toEqual(["PASS"]);
  },
  30_000,
);
