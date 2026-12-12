import { useSyncExternalStore } from "react";
import type { Crumb } from "./breadcrumbs";

/**
 * What the current page tells the shell's nav bar (docs/UI-PATTERNS.md §2): its parent, for the
 * back link on phones, and its title, which the bar shows once the large title has scrolled
 * away. One page header publishes at a time; a token keeps a page that is leaving from clearing
 * what the next one already set.
 *
 * The header also publishes slots on its title's line, so a form further down the page (a
 * wizard step, a tab's form) can put its 儲存 or 下一步 there (`SaveBar`) and its error under
 * the title, and a sub-page can put its ⓘ right after the title (`TabIntro`).
 */
export type NavBarState = {
  back?: Crumb;
  title?: string;
  collapsed: boolean;
  /** The title line's action area. */
  actions?: HTMLElement | null;
  /** Under the title: a form's one-line error. */
  notice?: HTMLElement | null;
  /** Right after the title's text, for the page's ⓘ; null when the header has its own. */
  info?: HTMLElement | null;
  /** A drill-in page's actions sit in the phone bar (its bell and account menu step aside). */
  docked?: boolean;
  /** A docked form's step back (‹ 上一步) stands in for the back link, as in iOS flows. */
  leading?: boolean;
};

let state: NavBarState = { collapsed: false };
let owner = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Claims the bar for one page header; returns its token. */
export function claimNavBar(
  back: Crumb | undefined,
  title: string | undefined,
  slots: Pick<NavBarState, "actions" | "notice" | "info"> = {},
): number {
  owner += 1;
  state = { back, title, collapsed: false, ...slots };
  emit();
  return owner;
}

export function setNavBarCollapsed(token: number, collapsed: boolean) {
  if (token !== owner || state.collapsed === collapsed) return;
  state = { ...state, collapsed };
  emit();
}

export function setNavBarDocked(token: number, docked: boolean) {
  if (token !== owner || Boolean(state.docked) === docked) return;
  state = { ...state, docked };
  emit();
}

/** Where the phone bar takes a drill-in page's actions; the shell registers it. */
let phoneDock: HTMLElement | null = null;
export const setPhoneDock = (node: HTMLElement | null) => {
  phoneDock = node;
};
export const getPhoneDock = () => phoneDock;

/** The phone bar's leading slot, for a docked form's step back. */
let phoneLead: HTMLElement | null = null;
export const setPhoneLead = (node: HTMLElement | null) => {
  phoneLead = node;
};
export const getPhoneLead = () => phoneLead;

/** A docked SaveBar takes (or gives back) the leading slot of the page that owns the bar. */
export function setNavBarLeading(leading: boolean) {
  if (Boolean(state.leading) === leading) return;
  state = { ...state, leading };
  emit();
}

export function releaseNavBar(token: number) {
  if (token !== owner) return;
  state = { collapsed: false };
  emit();
}

export function useNavBarState(): NavBarState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}
