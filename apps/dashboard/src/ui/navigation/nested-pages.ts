import { useEffect, useState } from "react";
import { LOCATION_CHANGED, PATH_CHANGED } from "./events.js";
import { appBack, currentEntryState, pushUrl, replaceUrl } from "./history.js";

/**
 * A section's own sub-pages in the URL (e.g. /admin/routes/r/<id>/access): follows browser
 * back/forward and the app's navigation. `go` pushes a page, `replace` swaps the current one
 * (after creating or deleting), `back` returns to the parent through history when we came from
 * it. `parse` and `toPath` must be stable (module-level) functions.
 */
export function useNestedPages<V>(parse: (pathname: string) => V, toPath: (view: V) => string) {
  const [view, setView] = useState<V>(() => parse(window.location.pathname));
  useEffect(() => {
    const sync = () => setView(parse(window.location.pathname));
    window.addEventListener("popstate", sync);
    window.addEventListener(LOCATION_CHANGED, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(LOCATION_CHANGED, sync);
    };
  }, [parse]);
  const move = (next: V, replace: boolean) => {
    const path = toPath(next);
    // Entries pushed here know the previous entry is a page of this section.
    // Paths may carry a query (e.g. a chosen period), which is part of the page.
    if (window.location.pathname + window.location.search !== path) {
      const state = { inSection: !replace || Boolean(currentEntryState()?.inSection) };
      if (replace) replaceUrl(path, state);
      else pushUrl(path, state);
    }
    setView(next);
    window.dispatchEvent(new Event(PATH_CHANGED));
  };
  return {
    view,
    go: (next: V) => move(next, false),
    replace: (next: V) => move(next, true),
    back: (parent: V) => {
      if (currentEntryState()?.inSection) appBack();
      else move(parent, true);
    },
  };
}
