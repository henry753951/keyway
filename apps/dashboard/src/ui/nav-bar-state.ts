import { useSyncExternalStore, type ReactNode } from "react";
import type { Crumb } from "./breadcrumbs.js";

/**
 * What the current page tells the shell's nav bar (docs/UI-PATTERNS.md §2): its parent, for the
 * back link on phones, and its title. One page header publishes at a time; a token keeps a page
 * that is leaving from clearing what the next one already set.
 *
 * - `pinned`: the page's title lives in the phone bar from the first frame (`phoneTitle="bar"`);
 *   otherwise it appears there once the large title has scrolled away (`collapsed`).
 * - `headerInfo` / `subInfo`: the page's ⓘ, shown after the title wherever the title is (the
 *   large title, or the phone bar when pinned). A sub-page (TabIntro) sets `subInfo`.
 * - Slots on the title's line let a form further down put its 儲存 there (`SaveBar`) and its
 *   error under the title.
 */
export type NavInfo = { label: string; content: ReactNode };

export type NavBarState = {
  back?: Crumb;
  title?: string;
  collapsed: boolean;
  pinned: boolean;
  /** The header's own ⓘ. */
  headerInfo?: NavInfo;
  /** A sub-page's ⓘ, shown when the header has none (TabIntro). */
  subInfo?: NavInfo;
  /** The title line's action area. */
  actions?: HTMLElement | null;
  /** Under the title: a form's one-line error. */
  notice?: HTMLElement | null;
  /** The phone bar's trailing slot for the page's actions (PhoneNavBar). */
  navActions?: HTMLElement | null;
  /** True while a PageHeader owns the bar. */
  owned: boolean;
};

const empty: NavBarState = { collapsed: false, pinned: false, owned: false };
let state: NavBarState = empty;
let owner = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const set = (next: Partial<NavBarState>) => {
  state = { ...state, ...next };
  emit();
};

/** Claims the bar for one page header; returns its token. */
export function claimNavBar(
  back: Crumb | undefined,
  title: string | undefined,
  options: Pick<NavBarState, "actions" | "notice"> & { pinned?: boolean; info?: NavInfo } = {},
): number {
  owner += 1;
  const { pinned = false, info, ...slots } = options;
  state = {
    back,
    title,
    collapsed: false,
    pinned,
    headerInfo: info,
    subInfo: state.subInfo,
    navActions: state.navActions,
    owned: true,
    ...slots,
  };
  emit();
  return owner;
}

export function setNavBarCollapsed(token: number, collapsed: boolean) {
  if (token !== owner || state.collapsed === collapsed) return;
  set({ collapsed });
}

export function releaseNavBar(token: number) {
  if (token !== owner) return;
  state = {
    ...empty,
    navActions: state.navActions,
    subInfo: state.subInfo,
  };
  emit();
}

/** The title line's slots moved (the actions went into the phone's top bar). */
export function setNavBarSlots(token: number, slots: Pick<NavBarState, "actions" | "notice">) {
  if (token !== owner || (state.actions === slots.actions && state.notice === slots.notice)) return;
  set(slots);
}

/** The header's ⓘ changed (a count in it). */
export function setHeaderInfo(token: number, info: NavInfo | undefined) {
  if (token !== owner) return;
  const current = state.headerInfo;
  if (
    current === info ||
    (current && info && current.label === info.label && current.content === info.content)
  )
    return;
  set({ headerInfo: info });
}

/** A sub-page's ⓘ, used when the page header has none of its own (TabIntro). */
export function setSubPageInfo(info: NavInfo | undefined) {
  set({ subInfo: info });
}

/** The ⓘ the page's title shows. */
export const pageInfo = (bar: NavBarState) => bar.headerInfo ?? bar.subInfo;

/** The phone bar's slot for page actions (PhoneNavBar), or null when it unmounts. */
export function setNavActionsSlot(element: HTMLElement | null) {
  if (state.navActions === element) return;
  set({ navActions: element });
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
