import { useEffect, useState, useSyncExternalStore } from "react";
import { waitGatewaySync, type ChangeReceipt, type GatewaySync } from "../client";

/**
 * The last change saved to each route in this tab, so the route page can say 「已生效 · 復原」
 * wherever the save happened (a sheet, the rules page, the new-route steps). In memory only:
 * a reload forgets it, and the route then shows the gateways' state for its newest version.
 */

/** How long 復原 is offered after a save. */
export const UNDO_MS = 10_000;

export type RouteSave = {
  routeId: string;
  receipt: ChangeReceipt;
  /** Date.now() when the answer arrived. */
  at: number;
  /** What was done, e.g. 「已儲存」 or 「已建立」. */
  label: string;
  /** How 復原 undoes it; null when it cannot (an undo itself). */
  undo:
    | { kind: "revert"; toRevision: number; expectedRevision: number }
    | { kind: "delete" }
    | null;
};

const saves = new Map<string, RouteSave>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export function recordSave(save: Omit<RouteSave, "at">): void {
  saves.set(save.routeId, { ...save, at: Date.now() });
  emit();
}

export function forgetSave(routeId: string): void {
  if (saves.delete(routeId)) emit();
}

/** A plain edit: 復原 goes back to the revision before it (nothing when nothing changed). */
export function recordEdit(routeId: string, receipt: ChangeReceipt, before: number): void {
  recordSave({
    routeId,
    receipt,
    label: "已儲存",
    undo:
      receipt.revision > before
        ? { kind: "revert", toRevision: before, expectedRevision: receipt.revision }
        : null,
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useRouteSave(routeId: string): RouteSave | null {
  const read = () => saves.get(routeId) ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The gateways' status, kept current with the long poll on `GET …/sync` while the page is
 * open and visible; `seed` (from the overview) shows until the first answer.
 */
export function useGatewaySync(seed: GatewaySync): GatewaySync {
  const [latest, setLatest] = useState<GatewaySync | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    let cursor: string | null = null;
    void (async () => {
      while (!stop.signal.aborted) {
        if (document.visibilityState !== "visible") {
          await pause(1_000, stop.signal);
          continue;
        }
        try {
          const next = await waitGatewaySync(cursor, stop.signal);
          if (next) {
            cursor = next.cursor;
            setLatest(next);
          }
          // A short breath between polls, so a server that answers at once is not hammered.
          await pause(250, stop.signal);
        } catch {
          // Offline or signed out: the overview refresh shows that; try again shortly.
          await pause(3_000, stop.signal);
        }
      }
    })();
    return () => stop.abort();
  }, []);
  return latest ?? seed;
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });

/** Date.now(), every `ms` while `active`. */
export function useTicker(active: boolean, ms = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [active, ms]);
  return now;
}
