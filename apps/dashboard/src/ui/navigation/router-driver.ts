import { scrollContentTo } from "../lib/scroll-root.js";
import {
  classifyTraverse,
  installNavigation,
  backPending,
  markAppBack,
  reportNavigation,
  takeAppBack,
  type Entry,
} from "./history.js";
import { forgetScroll, restoreScroll, saveScroll, startScrollMemory } from "./scroll-memory.js";

/**
 * The navigation module on a router that owns history (TanStack Router on the website). The
 * router performs every change; this driver reports each one, so pages behave as in Portal:
 *
 * - push / replace (a link, a tab): the page enters with the app's transition, at the top;
 * - a traverse the app's own ‹ started: animates back;
 * - any other traverse (iOS's edge swipe, the browser's buttons): the system already showed its
 *   own transition, or none, so the page is shown still, where it was.
 *
 * Scroll positions are the package's (`#app-scroll` and `data-scroll-memory` scrollers), kept per
 * history entry and held while a page that came back is still loading. Turn the router's own
 * scroll restoration off for these pages, so two systems never move one scroller.
 *
 * The first page of a load needs nothing: the module starts still (server HTML is never sent
 * transparent).
 */

/** A history location as the router reports it. */
export type RouterLocation = { href: string; pathname: string; state: unknown };

/**
 * What the driver uses of the router; TanStack Router's `router` fits as is. Methods, so a
 * router with richer (generic) signatures is accepted.
 */
export type HistoryRouter = {
  navigate(options: { href: string; replace?: boolean; state?: never }): unknown;
  history: {
    location: RouterLocation;
    back(): void;
    subscribe(
      listener: (event: { location: RouterLocation; action: { type: string } }) => void,
    ): unknown;
  };
  subscribe(event: "onRendered", listener: () => void): unknown;
};

const STACK_KEY = "keyway:web-nav-stack";

type HistoryState = { __TSR_key?: string; __TSR_index?: number; key?: string };

const entryOf = (location: RouterLocation): Entry => {
  const state = (location.state ?? {}) as HistoryState;
  return {
    key: state.__TSR_key ?? state.key ?? location.href,
    index: typeof state.__TSR_index === "number" ? state.__TSR_index : 0,
  };
};

function readStack(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STACK_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

let installed = false;

/** Once per page load, in the layout that uses the module (the router is one per tab). */
export function installRouterNavigation(router: HistoryRouter) {
  if (installed || typeof window === "undefined") return;
  installed = true;

  let current = entryOf(router.history.location);
  // The entry whose positions scroll events are recorded for: the page on screen, which is the
  // previous one until the next has rendered.
  let shown = current.key;
  const stack = readStack();
  const writeStack = () => {
    try {
      sessionStorage.setItem(STACK_KEY, JSON.stringify(stack.slice(-100)));
    } catch {
      // Blocked storage: back still works, only without knowing the previous URL after a reload.
    }
  };
  stack[current.index] = router.history.location.href;
  writeStack();

  // Whether the browser already animated this traverse (Safari 18, Chrome 118, Firefox 149).
  // Capturing on window, it runs before the router's own popstate listener.
  let uaTransition = false;
  window.addEventListener(
    "popstate",
    (event) => {
      uaTransition = event.hasUAVisualTransition === true;
    },
    { capture: true },
  );

  /** What to do with the scroll position once the new page has rendered. */
  let pending: { key: string; restore: boolean; reset: boolean } | null = null;
  // The router's `resetScroll` for this change (false for a filter kept in the address). It is
  // set right after the router hands the change to history, so read it a microtask later. An
  // internal field: without it, a new path starts at the top and a search change keeps its place.
  const resetScroll = () => (router as unknown as { _scroll?: { n?: boolean } })._scroll?.n;

  installNavigation({
    push: (url, state) => void router.navigate({ href: url, state: state as never }),
    replace: (url, state) =>
      void router.navigate({ href: url, state: state as never, replace: true }),
    back: () => {
      // A double click on ‹ goes back once (see browserBack).
      if (backPending()) return;
      markAppBack();
      router.history.back();
    },
    previousIs: (url) => current.index > 0 && stack[current.index - 1] === url,
    entryKey: () => current.key,
    entryState: () => (router.history.location.state as Record<string, unknown>) ?? null,
  });
  startScrollMemory(() => shown);

  router.history.subscribe(({ location, action }) => {
    const from = current;
    const to = entryOf(location);
    if (to.key === from.key) return;
    saveScroll(from.key);
    const fromPath = (stack[from.index] ?? "").split(/[?#]/)[0];
    current = to;
    if (action.type === "PUSH" || action.type === "REPLACE") {
      if (action.type === "REPLACE") forgetScroll(from.key);
      // Opening a page cuts the forward entries off.
      if (action.type === "PUSH") stack.length = to.index;
      stack[to.index] = location.href;
      writeStack();
      const next = { key: to.key, restore: false, reset: location.pathname !== fromPath };
      pending = next;
      queueMicrotask(() => {
        const value = resetScroll();
        if (typeof value === "boolean") next.reset = value;
      });
      reportNavigation(action.type === "PUSH" ? "push" : "replace", true, 0);
      return;
    }
    stack[to.index] = location.href;
    writeStack();
    const { animate, direction } = classifyTraverse(from, to, takeAppBack(), uaTransition);
    uaTransition = false;
    pending = { key: to.key, restore: true, reset: false };
    reportNavigation("traverse", animate, direction);
  });

  router.subscribe("onRendered", () => {
    const next = pending;
    pending = null;
    if (!next) return;
    shown = next.key;
    if (next.restore) restoreScroll(next.key);
    else if (next.reset) scrollContentTo(0);
  });
}
