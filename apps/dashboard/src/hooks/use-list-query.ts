import { useEffect, useState } from "react";
import { LOCATION_CHANGED } from "@/app/routes";
import { currentEntryState, replaceUrl, rewriteUrl } from "@/lib/navigation/history";

/**
 * A list's search, filters and sort in the URL query, so a view can
 * be shared and survives back. Values equal to the defaults are left out of the URL.
 */
export type ListQuery = Record<string, string>;

export function readListQuery<T extends ListQuery>(search: string, defaults: T): T {
  const params = new URLSearchParams(search);
  const state = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T & string)[]) {
    const value = params.get(key);
    if (value !== null) state[key] = value as T[typeof key];
  }
  return state;
}

/** The query string for a state: other parameters kept, defaults dropped. */
export function writeListQuery<T extends ListQuery>(search: string, state: T, defaults: T): string {
  const params = new URLSearchParams(search);
  for (const key of Object.keys(defaults)) {
    const value = state[key];
    if (value === undefined || value === defaults[key]) params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * `[state, update]`: `update({ q: "gpu" })` changes the address in place (typing does not stack
 * up back presses). A parameter that picks the page shown (a section's tab, `?tab=log`) passes
 * `{ page: true }`: it goes through the navigation module (`replaceUrl`), so the section's stage
 * shows the new page as a navigation. `defaults` must be stable (module-level).
 */
export function useListQuery<T extends ListQuery>(
  defaults: T,
): [T, (patch: Partial<T>, options?: { page?: boolean }) => void] {
  const [state, setState] = useState(() => readListQuery(window.location.search, defaults));
  useEffect(() => {
    const sync = () => setState(readListQuery(window.location.search, defaults));
    window.addEventListener("popstate", sync);
    window.addEventListener(LOCATION_CHANGED, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(LOCATION_CHANGED, sync);
    };
  }, [defaults]);
  const update = (patch: Partial<T>, options: { page?: boolean } = {}) => {
    const next = { ...state, ...patch };
    const url = window.location.pathname + writeListQuery(window.location.search, next, defaults);
    // A section's sub-page keeps its entry's own state (`inSection`: ‹ pops to the list).
    if (options.page) replaceUrl(url, currentEntryState() ?? undefined);
    else rewriteUrl(url);
    setState(next);
  };
  return [state, update];
}
