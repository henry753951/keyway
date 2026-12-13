import type { InstallStep, PushStep } from "@/features/device-setup/model";

export type ItemId = "passkey" | "mfa" | "linked" | "browser" | "install" | "push";
export type GroupId = "account" | "device";

/** done: really set up; todo: can be done now; blocked: needs another item first; unknown: still reading. */
export type ItemStatus = "done" | "todo" | "blocked" | "unknown";

export type Item = { id: ItemId; group: GroupId; status: ItemStatus };

/** What is known about the account (server) and this device (browser). Undefined: still reading. */
export type Facts = {
  passkeys?: number | null;
  /** The authenticator can be set up here (the server offers it), and whether it is on. */
  mfa?: { available: boolean; enabled: boolean };
  /** Providers the portal offers and those this account has linked. */
  linked?: { offered: number; linked: number };
  /** In an app's built-in browser (LINE, Instagram…): nothing else on this device can be done there. */
  inApp: boolean;
  install: InstallStep;
  push: PushStep;
};

/** Short names for the home card's line (Passkey、雙重驗證、通知). */
export const shortNames: Record<ItemId, string> = {
  passkey: "Passkey",
  mfa: "雙重驗證",
  linked: "連結帳號",
  browser: "換瀏覽器開啟",
  install: "加入主畫面",
  push: "通知",
};

export const groupTitles: Record<GroupId, string> = { account: "帳號安全", device: "這台裝置" };

const pushStatus = (push: PushStep): ItemStatus | null =>
  push === "unavailable"
    ? null
    : push === "done"
      ? "done"
      : push === "unknown"
        ? "unknown"
        : push === "install-first"
          ? "blocked"
          : "todo";

/** The items that apply to this person on this device, in display order. */
export function planItems(facts: Facts): Item[] {
  const items: Item[] = [];
  const add = (id: ItemId, group: GroupId, status: ItemStatus | null) => {
    if (status) items.push({ id, group, status });
  };
  if (facts.passkeys !== null)
    add(
      "passkey",
      "account",
      facts.passkeys === undefined ? "unknown" : facts.passkeys > 0 ? "done" : "todo",
    );
  if (!facts.mfa) add("mfa", "account", "unknown");
  else if (facts.mfa.available || facts.mfa.enabled)
    add("mfa", "account", facts.mfa.enabled ? "done" : "todo");
  if (!facts.linked) add("linked", "account", "unknown");
  else if (facts.linked.offered > 0)
    add("linked", "account", facts.linked.linked > 0 ? "done" : "todo");

  if (facts.inApp) add("browser", "device", "todo");
  if (facts.install !== "unavailable")
    add(
      "install",
      "device",
      facts.install === "installed" ? "done" : facts.inApp ? "blocked" : "todo",
    );
  const push = pushStatus(facts.push);
  add("push", "device", push && facts.inApp && push !== "done" ? "blocked" : push);
  return items;
}

export type Progress = { done: number; total: number; left: number; pending: boolean };

/** 已完成 3／5; `left` is what the home card counts (blocked ones too: they are still to do). */
export function progressOf(items: Item[]): Progress {
  const known = items.filter((item) => item.status !== "unknown");
  const done = known.filter((item) => item.status === "done").length;
  return {
    done,
    total: known.length,
    left: known.length - done,
    pending: known.length !== items.length,
  };
}

/** The first item worth doing now (where the screen scrolls and focuses when reopened). */
export const nextItem = (items: Item[]) => items.find((item) => item.status === "todo") ?? null;

/** What this device remembers for one account (localStorage). */
export type Memory = {
  /** 開始使用 has opened by itself once for this account on this device. */
  shown: boolean;
  /** The portal was installed here (seen as the app, or `appinstalled`). */
  installed: boolean;
  /** The home card stays away until then (epoch ms). */
  cardHiddenUntil: number | null;
};

export const emptyMemory: Memory = { shown: false, installed: false, cardHiddenUntil: null };
export const cardSnoozeMs = 7 * 24 * 60 * 60 * 1000;
export const memoryKey = (userId: string) => `keyway.getting-started:${userId}`;

export function parseMemory(raw: string | null): Memory {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object") return emptyMemory;
    const record = value as Record<string, unknown>;
    return {
      shown: record.shown === true,
      installed: record.installed === true,
      cardHiddenUntil:
        typeof record.cardHiddenUntil === "number" && Number.isFinite(record.cardHiddenUntil)
          ? record.cardHiddenUntil
          : null,
    };
  } catch {
    return emptyMemory;
  }
}

/**
 * Opens by itself once per account on this device, once every fact is known, when something is
 * left, and only while the screen is idle (`busy`: a dialog, sheet, menu, ceremony, a field in
 * use, a sign-in continuing, a tour).
 */
export const shouldAutoOpen = (progress: Progress, memory: Memory, busy: boolean) =>
  !memory.shown && !progress.pending && progress.left > 0 && !busy;

/** The home card 完成設定（剩 N 項）: after the screen has been seen, while something is left. */
export const cardVisible = (progress: Progress, memory: Memory, now: number) =>
  memory.shown &&
  !progress.pending &&
  progress.left > 0 &&
  (memory.cardHiddenUntil === null || now >= memory.cardHiddenUntil);

/** The account menu's entry: 開始使用 · 2, or 開始使用 when nothing is left. */
export const menuLabel = (progress: Progress) =>
  progress.left > 0 && !progress.pending ? `開始使用 · ${progress.left}` : "開始使用";
