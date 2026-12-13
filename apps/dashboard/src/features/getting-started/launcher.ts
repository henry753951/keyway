import { useEffect, useSyncExternalStore } from "react";
import { shouldAutoOpen } from "./model";
import { closeGettingStarted, openGettingStarted, remember } from "./store";
import type { GettingStarted } from "./use-getting-started";

/**
 * Whether the person is in the middle of something: a dialog, sheet, menu, popover or ceremony
 * on screen, or a field in use. 開始使用 never opens over that.
 */
export function screenBusy(): boolean {
  if (document.querySelector("[data-focus-layout]")) return true;
  if (
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]',
    )
  )
    return true;
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches("input, textarea, select"))
  );
}

/** Watches the page for that, only while `watch`, so idle pages pay nothing. */
function useScreenBusy(watch: boolean) {
  return useSyncExternalStore(
    (onChange) => {
      if (!watch) return () => undefined;
      const observer = new MutationObserver(onChange);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ["data-focus-layout", "data-state"],
      });
      document.addEventListener("focusin", onChange);
      document.addEventListener("focusout", onChange);
      return () => {
        observer.disconnect();
        document.removeEventListener("focusin", onChange);
        document.removeEventListener("focusout", onChange);
      };
    },
    () => watch && screenBusy(),
    () => false,
  );
}

/** The screen has to have been idle this long (a ceremony reached by a link loads first). */
const settleMs = 1200;

/**
 * Opens 開始使用 by itself once per account on this device, after sign-in, when something is
 * left. Never over anything else (`blocked` adds the shell's reasons: a sign-in continuing, a
 * tour); it waits until the screen has been idle for a moment. A ceremony taking the screen
 * while it is open closes it, and it does not count as shown.
 */
export function useGettingStartedLauncher(setup: GettingStarted, blocked: boolean) {
  // Account-wide progress cannot tell us whether this browser is installed or has push.
  // Keep automatic setup scoped to the current account on this device.
  const due = !setup.open && shouldAutoOpen(setup.progress, setup.memory, false);
  const busy = useScreenBusy(due);
  const ready = due && !blocked && !busy;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      if (screenBusy()) return;
      openGettingStarted();
    }, settleMs);
    return () => window.clearTimeout(timer);
  }, [ready]);
  // A route ceremony (such as binding an account) taking the screen wins; we come back next visit.
  const ceremony = useSyncExternalStore(
    (onChange) => {
      if (!setup.open) return () => undefined;
      const observer = new MutationObserver(onChange);
      observer.observe(document.body, { subtree: true, childList: true });
      return () => observer.disconnect();
    },
    () => setup.open && document.querySelector("[data-focus-layout]") !== null,
    () => false,
  );
  useEffect(() => {
    if (!ceremony) return;
    closeGettingStarted();
    remember({ shown: false });
  }, [ceremony]);
}
