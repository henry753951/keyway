import { useSyncExternalStore } from "react";
import { LOCATION_CHANGED, PATH_CHANGED } from "@/app/routes";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(LOCATION_CHANGED, onChange);
  window.addEventListener(PATH_CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(LOCATION_CHANGED, onChange);
    window.removeEventListener(PATH_CHANGED, onChange);
  };
}

/**
 * The current path, following the app's navigation, a section's own sub-pages and back/forward.
 * Lets a section tell its tab pages (header and sub-nav shown) from the pages below them.
 */
export function usePathname(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname.replace(/\/+$/, "") || "/",
    () => "/",
  );
}
