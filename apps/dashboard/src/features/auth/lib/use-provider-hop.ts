import { useEffect, useRef } from "react";
import { currentAuthWindowMode, type AuthWindowMode } from "@/lib/display-mode";
import { newAuthAttempt, openAuthWindow, watchAuthPopup } from "./auth-popup";
import { readOAuthResult, type OAuthResult } from "./oauth-result";

export type HopOutcome = "navigating" | "waiting" | "blocked";

/**
 * A GitHub / Discord round trip. In a browser tab (and Apple's web apps) this window goes to
 * the provider and comes back; in an installed Chromium app the provider opens in a separate
 * window and `onResult` receives what its landing page reported. `onIdle` runs when that
 * window closes without a result.
 */
export function useProviderHop() {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return async function hop(
    start: (popup?: string) => Promise<string>,
    handlers: { onResult: (result: OAuthResult | null) => void; onIdle: () => void },
    mode: AuthWindowMode = currentAuthWindowMode(),
  ): Promise<HopOutcome> {
    stop.current?.();
    stop.current = null;
    if (mode === "window") {
      window.location.assign(await start());
      return "navigating";
    }
    const nonce = newAuthAttempt(window.sessionStorage);
    const popup = openAuthWindow(await start(nonce));
    if (!popup) return "blocked";
    stop.current = watchAuthPopup({
      nonce,
      popup,
      onResult: (params) => {
        stop.current = null;
        handlers.onResult(readOAuthResult(params));
      },
      onClosed: handlers.onIdle,
    });
    return "waiting";
  };
}

export const WAITING_TEXT = "在新視窗完成登入…";
export const BLOCKED_TEXT = "瀏覽器擋下了登入視窗。請允許這個網站開啟彈出式視窗，再試一次。";
