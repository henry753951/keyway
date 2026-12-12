import {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Crumb } from "../breadcrumbs.js";

/*
 * Route-driven chrome (2026-12-09): breadcrumbs, ‹ back, the phone bar's back link, the pane's
 * back, the document title and a section's crumbs all come from one route table, never from
 * crumbs a page writes by hand. The app builds the trail of the current URL from its table
 * (`createRouteTable`) and provides it with `RouteTrailProvider`;
 * `PageHeader` and `SectionLayout` read it. A page names only itself: its header's title, which
 * also names its URL for the pages below it (`nameRoute`).
 */

/** Paths only: a query is part of a page, but not of where it sits. */
const pathOf = (href: string) => href.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");

/** Titles and parents that pages gave their URLs (a machine's name, a token's), by path. */
const names = new Map<string, { title: string; parent?: string }>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

/**
 * Names a URL: the title its pages above and below show for it, and optionally its parent when
 * that depends on the data (a machine shared with you sits under 分享給我). The last name wins.
 */
export function nameRoute(href: string, title: string, parent?: string) {
  const path = pathOf(href);
  const current = names.get(path);
  // A header names the title; the page that knows the parent (from its data) adds it. Both stay.
  const next = { title, parent: parent ?? current?.parent };
  if (current?.title === next.title && current.parent === next.parent) return;
  names.set(path, next);
  notify();
}

/** The title a page gave its URL, if any. */
export const routeName = (href: string) => names.get(pathOf(href))?.title;

/** For a page or a section: names its URL while it is shown. */
export function useRouteName(href: string | undefined, title: string | undefined, parent?: string) {
  useLayoutEffect(() => {
    if (href && title) nameRoute(href, title, parent);
  }, [href, title, parent]);
}

/** Re-renders when a page names its URL; returns a number that changes each time. */
export function useRouteNames(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}

/** A route's parameters: `:name` segments of its path, by name. */
export type RouteParams = Record<string, string>;

/**
 * One page of the app's route table. Every page declares its title (for a URL no header has
 * named yet, a deep link) and where it sits: `parent` is a path pattern filled from this page's
 * parameters, `null` for the top of a trail, or left out when the URL says it (the nearest
 * shorter URL that is itself a page).
 */
export type RouteEntry = {
  /** `/services/apps/:name/settings`: `:x` is one segment. */
  path: string;
  title: string | ((params: RouteParams, path: string) => string);
  parent?: string | null | ((params: RouteParams, path: string) => string | null);
  /**
   * A tab of its parent (a machine's 設定): shown, it is the parent's page with this tab
   * selected, so the trail ends at the parent; a page below it still goes through it.
   */
  tab?: boolean;
};

export type RouteMatch = { entry: RouteEntry; params: RouteParams; path: string };

export type RouteTable = {
  entries: readonly RouteEntry[];
  /** The page at `pathname`: the entry with the most fixed segments that matches it. */
  match: (pathname: string) => RouteMatch | null;
  /** From the top of its trail down to the page at `pathname`; empty when it is not a page. */
  trail: (pathname: string) => Crumb[];
};

const segments = (path: string) => path.split("/").filter(Boolean);

function fill(pattern: string, params: RouteParams): string {
  return (
    "/" +
    segments(pattern)
      .map((part) => (part.startsWith(":") ? (params[part.slice(1)] ?? part) : part))
      .join("/")
  );
}

/** The app's route table: one list of pages, the source of every trail, back and title. */
export function createRouteTable(entries: readonly RouteEntry[]): RouteTable {
  const compiled = entries.map((entry) => ({
    entry,
    parts: segments(entry.path),
    fixed: segments(entry.path).filter((part) => !part.startsWith(":")).length,
  }));

  function match(pathname: string): RouteMatch | null {
    const path = pathOf(pathname);
    const parts = segments(path);
    let best: (typeof compiled)[number] | null = null;
    let params: RouteParams = {};
    for (const candidate of compiled) {
      if (candidate.parts.length !== parts.length) continue;
      const found: RouteParams = {};
      const fits = candidate.parts.every((part, index) => {
        if (part.startsWith(":")) {
          found[part.slice(1)] = decodeURIComponent(parts[index]!);
          return true;
        }
        return part === parts[index];
      });
      if (fits && (!best || candidate.fixed > best.fixed)) {
        best = candidate;
        params = found;
      }
    }
    return best ? { entry: best.entry, params, path } : null;
  }

  /** The page above: the page's own parent (named, then declared), else the URL's. */
  function parentOf(at: RouteMatch): string | null {
    const named = names.get(at.path)?.parent;
    if (named) return pathOf(named);
    const { parent } = at.entry;
    if (parent === null) return null;
    if (typeof parent === "string") return fill(parent, at.params);
    if (typeof parent === "function") {
      const value = parent(at.params, at.path);
      return value === null ? null : pathOf(value);
    }
    let path = at.path;
    while (path !== "/") {
      path = path.slice(0, path.lastIndexOf("/")) || "/";
      if (match(path)) return path;
    }
    return null;
  }

  function trail(pathname: string): Crumb[] {
    const crumbs: Crumb[] = [];
    let at = match(pathname);
    // A tab shown is its parent's page.
    if (at?.entry.tab) {
      const parent = parentOf(at);
      at = parent === null ? at : match(parent);
    }
    // A table mistake (a cycle) can never hang a page.
    for (let guard = 0; at && guard < 16; guard += 1) {
      const title =
        typeof at.entry.title === "string" ? at.entry.title : at.entry.title(at.params, at.path);
      crumbs.unshift({ label: names.get(at.path)?.title ?? title, href: at.path });
      const parent = parentOf(at);
      if (parent === null || crumbs.some((crumb) => crumb.href === parent)) break;
      at = match(parent);
    }
    return crumbs;
  }

  return { entries, match, trail };
}

const RouteTrail = createContext<Crumb[] | null>(null);

/** For the app's shell: the trail of the current URL, from its route table. */
export function RouteTrailProvider({
  trail,
  children,
}: {
  trail: Crumb[] | null;
  children: ReactNode;
}) {
  return <RouteTrail.Provider value={trail}>{children}</RouteTrail.Provider>;
}

/** The current URL's trail (context root first, the page itself last); null without a table. */
export const useRouteTrail = () => useContext(RouteTrail);

/** The trail with its last crumb titled `title` (the page names itself). */
export function withOwnTitle(trail: Crumb[], title: string | undefined): Crumb[] {
  if (!title || trail.length === 0) return trail;
  const last = trail[trail.length - 1]!;
  return last.label === title ? trail : [...trail.slice(0, -1), { ...last, label: title }];
}
