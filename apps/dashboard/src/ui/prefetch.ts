import { useEffect, useLayoutEffect, useRef } from "react";
import { createIntentGate, type IntentGate } from "./lib/pending.js";

export { INTENT_HOVER_MS } from "./lib/pending.js";

/*
 * Loading a page ahead of opening it (DESIGN.md §6.1). The app registers how (Portal: its
 * route-data preparation; the website: `router.preloadRoute`); links and rows call it on intent.
 */

let prefetcher: ((url: string) => void) | undefined;

/** How this app loads a page's code and data ahead. `undefined` stops prefetching. */
export function setPrefetch(prefetch: ((url: string) => void) | undefined) {
  prefetcher = prefetch;
}

/** Loads an in-app page ahead of opening it. A hint: never throws, ignores other sites. */
export function prefetchUrl(url: string) {
  if (!prefetcher || !url.startsWith("/") || url.startsWith("//")) return;
  try {
    prefetcher(url);
  } catch {
    // The page loads anyway when opened.
  }
}

type IntentHandlers = {
  onPointerEnter: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onTouchStart: (event: React.TouchEvent<HTMLElement>) => void;
  onFocus: (event: React.FocusEvent<HTMLElement>) => void;
  onBlur: (event: React.FocusEvent<HTMLElement>) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
};

/**
 * Handlers for a link: a press (pointer down, touch start, Enter) prefetches `href` at once; a
 * mouse hover or keyboard focus that stays INTENT_HOVER_MS does too. Spread them on the
 * element. `href` undefined turns it off.
 */
export function useIntentPrefetch(href: string | undefined): IntentHandlers {
  const target = useRef(href);
  const gate = useRef<IntentGate | null>(null);
  useLayoutEffect(() => {
    target.current = href;
  });
  useEffect(() => () => gate.current?.dispose(), []);
  const intent = () => {
    if (!target.current) return null;
    gate.current ??= createIntentGate(() => {
      if (target.current) prefetchUrl(target.current);
    });
    return gate.current;
  };
  return {
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") intent()?.hover();
    },
    onPointerLeave: () => gate.current?.leave(),
    onPointerDown: (event) => {
      if (event.button === 0) intent()?.press();
    },
    onTouchStart: () => intent()?.press(),
    onFocus: (event) => {
      if (event.currentTarget.matches(":focus-visible")) intent()?.hover();
    },
    onBlur: () => gate.current?.leave(),
    onKeyDown: (event) => {
      if (event.key === "Enter") intent()?.press();
    },
  };
}
