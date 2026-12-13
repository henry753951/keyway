import { useSyncExternalStore } from "react";
import { emptyMemory, memoryKey, parseMemory, type Memory } from "./model";

/*
 * 開始使用's shared state: whether the screen is open (the shell, the home card and the account
 * menu open it) and what this device remembers for the signed-in account.
 */

type Snapshot = { open: boolean; userId: string | null; memory: Memory };

let snapshot: Snapshot = { open: false, userId: null, memory: emptyMemory };
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/** The signed-in account: its memory on this device is read (a shared computer has one per person). */
export function selectGettingStartedAccount(userId: string) {
  if (snapshot.userId !== userId) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(memoryKey(userId)) ?? null;
    } catch {
      raw = null;
    }
    opener = null;
    snapshot = { open: false, userId, memory: parseMemory(raw) };
  }
}

export function remember(change: Partial<Memory>) {
  const memory = { ...snapshot.memory, ...change };
  if (snapshot.userId)
    try {
      storage()?.setItem(memoryKey(snapshot.userId), JSON.stringify(memory));
    } catch {
      // Blocked storage: the screen may open once more next visit; nothing else depends on it.
    }
  set({ memory });
}

/** Where focus was when the screen opened; it goes back there (or to the page) on close. */
let opener: Element | null = null;

export function openGettingStarted() {
  if (snapshot.open) return;
  opener = document.activeElement;
  if (!snapshot.memory.shown) remember({ shown: true });
  set({ open: true });
}

export function closeGettingStarted() {
  set({ open: false });
  const target =
    opener instanceof HTMLElement && opener.isConnected && opener !== document.body
      ? opener
      : document.getElementById("main-content");
  opener = null;
  window.setTimeout(() => target?.focus({ preventScroll: true }), 50);
}

export function useGettingStartedStore(): Snapshot {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => snapshot,
    () => snapshot,
  );
}
