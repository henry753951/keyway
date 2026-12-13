import { useSyncExternalStore } from "react";
import { scrollContentTo } from "../lib/scroll-root.js";
import { forgetScroll, restoreScroll, saveScroll, startScrollMemory } from "./scroll-memory.js";

/**
 * The dashboard's one door to the History API (docs/UI-PATTERNS.md §5a). Every history entry the
 * app makes carries a key and its position in the session, so the app knows, for each change of
 * page, what kind it was and whether to animate it:
 *
 * - **push / replace**: the app opened a page (a tap, a link): animate.
 * - **traverse** started by the app's own back (the nav bar's ‹, a breadcrumb, a section's up):
 *   animate back.
 * - **any other traverse**: the browser's back/forward buttons, the edge swipe of iOS (Safari and
 *   home-screen apps) or Android, history.go from elsewhere. The system has already shown its own
 *   transition, or shows none: the app shows the page as it was, still, with its scroll position.
 *
 * Only the app's own back is trusted to animate; the browser's `hasUAVisualTransition` (Safari 18,
 * Chrome 118, Firefox 149) is a second veto, never a requirement.
 */

const STATE_KEY = "keywayNav";
const STACK_KEY = "keyway:nav-stack";
/** How long the app's own history.back() may take to arrive as popstate. */
const APP_BACK_WINDOW_MS = 1000;

export type Entry = { key: string; index: number };
export type NavigationKind = "initial" | "push" | "replace" | "traverse";
export type NavigationMotion = {
  kind: NavigationKind;
  /** Play the app's own transition. */
  animate: boolean;
  /** Through history: -1 back, 1 forward, 0 neither. */
  direction: -1 | 0 | 1;
  /** Increases with every change of page. */
  seq: number;
  /** When it was announced (performance.now()); 0 for the first page of a load. */
  at: number;
};

/** What a popstate was: the app's back animates, anything else shows the page as it was. */
export function classifyTraverse(
  from: Entry,
  to: Entry,
  appBack: boolean,
  uaTransition: boolean,
): Pick<NavigationMotion, "animate" | "direction"> {
  const direction = Math.sign(to.index - from.index) as -1 | 0 | 1;
  return { direction, animate: appBack && direction === -1 && !uaTransition };
}

function entryOf(state: unknown): Entry | null {
  if (typeof state !== "object" || state === null || !(STATE_KEY in state)) return null;
  const value = (state as Record<string, unknown>)[STATE_KEY];
  if (typeof value !== "object" || value === null) return null;
  const { key, index } = value as Record<string, unknown>;
  return typeof key === "string" && typeof index === "number" ? { key, index } : null;
}

const newKey = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
const here = () => window.location.pathname + window.location.search;

let current: Entry = { key: "", index: 0 };
/** The URL of each entry of this tab's session, by index (sessionStorage survives a reload). */
let stack: string[] = [];
let appBackUntil = 0;
// The first page of a load is shown still: it is already on screen (server HTML, or the app's
// first frame), and an entrance would send it transparent until JavaScript runs.
let motion: NavigationMotion = { kind: "initial", animate: false, direction: 0, seq: 0, at: 0 };
const listeners = new Set<() => void>();

function readStack(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STACK_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}
function writeStack() {
  try {
    sessionStorage.setItem(STACK_KEY, JSON.stringify(stack.slice(-100)));
  } catch {
    // Blocked storage: back still works, only without knowing the previous URL after a reload.
  }
}

function announce(kind: NavigationKind, animate: boolean, direction: -1 | 0 | 1) {
  motion = { kind, animate, direction, seq: motion.seq + 1, at: performance.now() };
  listeners.forEach((listener) => listener());
}

function stateWith(extra: object | undefined, entry: Entry) {
  return { ...extra, [STATE_KEY]: entry };
}

function onPopState(event: PopStateEvent) {
  const from = current;
  saveScroll(from.key);
  let to = entryOf(event.state);
  if (!to) {
    // An entry made outside this module (a #hash link): it follows the one we were on.
    to = { key: newKey(), index: from.index + 1 };
    window.history.replaceState(stateWith(event.state ?? undefined, to), "");
  }
  const { animate, direction } = classifyTraverse(
    from,
    to,
    takeAppBack(),
    event.hasUAVisualTransition === true,
  );
  current = to;
  stack[to.index] = here();
  writeStack();
  announce("traverse", animate, direction);
  restoreScroll(to.key);
}

let installed = false;

/**
 * How the app changes pages. The browser driver (the default) owns the History API itself: an
 * app whose router does not (Portal's) uses it as is. A router that owns history (TanStack
 * Router on the website) installs its own driver instead: it performs the change with the
 * router and reports each change with `reportNavigation`, so transitions, the back link and
 * scroll memory behave the same in every app (see MIGRATING.md).
 */
export type NavigationDriver = {
  /** Opens a page in a new history entry, at the top. */
  push: (url: string, state?: object) => void;
  /** Shows another page in this entry. */
  replace: (url: string, state?: object) => void;
  /** The app's own back (‹, a section's up): pops one entry and animates back. */
  back: () => void;
  /** Whether the previous entry of this session is `url`. */
  previousIs: (url: string) => boolean;
  /** The key of the entry on screen. */
  entryKey: () => string;
  /** The extra state of the entry on screen (`{ inSection: true }`). */
  entryState: () => Record<string, unknown> | null;
};

const browserDriver: NavigationDriver = {
  push: browserPush,
  replace: browserReplace,
  back: browserBack,
  previousIs: (url) => current.index > 0 && stack[current.index - 1] === url,
  entryKey: () => current.key,
  entryState: () => {
    const state: unknown = window.history.state;
    return typeof state === "object" && state !== null ? (state as Record<string, unknown>) : null;
  },
};
let driver: NavigationDriver = browserDriver;

/**
 * Once, before the app renders. Without a driver: takes over scroll restoration, names the
 * current entry, and listens to popstate before anything else does (so the app's own listeners
 * read the result). With one: the router's driver is used from now on; it reports changes with
 * `reportNavigation` and keeps scroll positions with `startScrollMemory`/`saveScroll`/
 * `restoreScroll`.
 */
export function installNavigation(custom?: NavigationDriver) {
  if (installed) return;
  installed = true;
  if (custom) {
    driver = custom;
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    return;
  }
  if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  stack = readStack();
  const existing = entryOf(window.history.state);
  current = existing ?? { key: newKey(), index: Math.max(0, window.history.length - 1) };
  if (!existing) window.history.replaceState(stateWith(window.history.state, current), "");
  stack[current.index] = here();
  writeStack();
  window.addEventListener("popstate", onPopState);
  startScrollMemory(() => current.key);
  // A reload or a return from another site: the page comes back where it was.
  if (existing) restoreScroll(current.key);
}

function browserPush(url: string, extra?: object) {
  saveScroll(current.key);
  // The address may have changed in place since (a filter, a #section).
  stack[current.index] = here();
  current = { key: newKey(), index: current.index + 1 };
  window.history.pushState(stateWith(extra, current), "", url);
  stack.length = current.index;
  stack[current.index] = here();
  writeStack();
  announce("push", true, 0);
  scrollContentTo(0);
}

function browserReplace(url: string, extra?: object) {
  forgetScroll(current.key);
  current = { key: newKey(), index: current.index };
  window.history.replaceState(stateWith(extra, current), "", url);
  stack[current.index] = here();
  writeStack();
  announce("replace", true, 0);
  scrollContentTo(0);
}

function browserBack() {
  // A second press before the first back has landed (a double click on ‹) goes back once:
  // history.back() is asynchronous, so the same ‹ is still under the pointer.
  if (backPending()) return;
  markAppBack();
  window.history.back();
}

/**
 * The next traverse within a second is the app's own back (a driver calls this right before it
 * asks its router to go back), so it animates.
 */
export function markAppBack() {
  appBackUntil = Date.now() + APP_BACK_WINDOW_MS;
}

/** The app's own back has been asked for and its traverse has not arrived yet. */
export const backPending = () => Date.now() < appBackUntil;

/** Whether a traverse that arrives now was started by the app's own back (and clears it). */
export function takeAppBack(): boolean {
  const value = Date.now() < appBackUntil;
  appBackUntil = 0;
  return value;
}

/** Opens a page in a new history entry, at the top. */
export const pushUrl = (url: string, extra?: object) => driver.push(url, extra);

/** Shows another page in this entry (after creating or deleting): it starts at the top. */
export const replaceUrl = (url: string, extra?: object) => driver.replace(url, extra);

/** The app's own back (‹, a section's up): pops one entry and animates back. */
export const appBack = () => driver.back();

/** Whether the previous entry of this session is `url`, so going back there can pop it. */
export const previousIs = (url: string): boolean => driver.previousIs(url);

/** The key of the entry on screen, for state kept per history entry (a list's row sizes). */
export const currentEntryKey = () => driver.entryKey();

/** The extra state of the entry on screen (`{ inSection: true }` for a section's sub-page). */
export const currentEntryState = () => driver.entryState();

/**
 * A driver reports each change of page: the kind, whether to play the app's transition, and the
 * direction through history (-1 back, 1 forward).
 */
export function reportNavigation(kind: NavigationKind, animate: boolean, direction: -1 | 0 | 1) {
  announce(kind, animate, direction);
}

export const navigationMotion = () => motion;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The last change of page, for transitions. */
export function useNavigationMotion(): NavigationMotion {
  return useSyncExternalStore(subscribe, navigationMotion, navigationMotion);
}
export function rewriteUrl(url: string) {
  window.history.replaceState(window.history.state, "", url);
  // Before installNavigation (module evaluation) there is no stack yet: nothing to keep.
  if (!installed) return;
  stack[current.index] = here();
  writeStack();
}
