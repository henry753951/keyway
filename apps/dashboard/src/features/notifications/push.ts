import { isStandalone } from "@/lib/display-mode";
import { removeDevice, subscribeDevice } from "./client";

/**
 * This browser's side of Web Push: the dashboard's service worker (public/notifications-sw.js)
 * and its push subscription. The server keeps the list of devices.
 */

const WORKER = "/notifications-sw.js";
export const NAVIGATE_MESSAGE = "keyway:navigate";

/** Follows a notification's link inside the app. */
export function followLink(url: string, navigate: (path: string) => void) {
  navigate(url);
}

export type PushState =
  /** No service worker or Push API (or not a secure context). */
  | "unsupported"
  /** iPhone/iPad in a browser tab: push only works from the Home Screen app. */
  | "install-first"
  | "denied"
  | "prompt"
  | "granted";

const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function pushState(): PushState {
  const supported =
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  if (!supported) return isAppleMobile() && !isStandalone() ? "install-first" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" ? "granted" : "prompt";
}

/** Registers (or updates) the worker; harmless where push is not available. */
export async function registerNotificationsWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(WORKER, { scope: "/" });
  } catch {
    return null;
  }
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}
const base64url = (buffer: ArrayBuffer | null) =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "")
    : "";

/** "Chrome · macOS"-style default name; the person can rename it. */
export function guessDeviceLabel(userAgent = navigator.userAgent): string {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\/|FxiOS/.test(userAgent)
      ? "Firefox"
      : /Chrome\/|CriOS/.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "瀏覽器";
  const system = /iPhone|iPod/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "macOS"
          : /Windows/.test(userAgent)
            ? "Windows"
            : /Linux/.test(userAgent)
              ? "Linux"
              : "";
  return system ? `${browser} · ${system}` : browser;
}

export class PushPermissionError extends Error {}

/** Asks for permission (from a click), subscribes this browser and registers it. */
export async function enablePushHere(publicKey: string): Promise<string> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new PushPermissionError("permission");
  const registration = await registerNotificationsWorker();
  if (!registration) throw new PushPermissionError("worker");
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  // A subscription made with another key (rotated VAPID keys) cannot receive our pushes.
  const wanted = base64url(keyBytes(publicKey).buffer);
  if (subscription && base64url(subscription.options.applicationServerKey) !== wanted) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  return subscribeDevice({
    endpoint: subscription.endpoint,
    keys: {
      p256dh: base64url(subscription.getKey("p256dh")),
      auth: base64url(subscription.getKey("auth")),
    },
    label: guessDeviceLabel(),
  });
}

/**
 * After a sign-in: re-registers this browser's existing subscription, so Keyway ties it to the
 * new session and can leave it out of pushes this session asked for itself (another-device
 * approvals). Does nothing without permission or a subscription.
 */
export async function refreshPushHere(): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const subscription = await currentSubscription();
  if (!subscription) return;
  await subscribeDevice({
    endpoint: subscription.endpoint,
    keys: {
      p256dh: base64url(subscription.getKey("p256dh")),
      auth: base64url(subscription.getKey("auth")),
    },
    label: guessDeviceLabel(),
  });
}

/**
 * Closes this device's shown notifications with `tag`: the page shows the same thing, so the
 * notification is not needed here (the server skips this device's closing push for it).
 */
export async function closeShownNotifications(tag: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const shown = (await registration?.getNotifications({ tag })) ?? [];
  for (const notification of shown) notification.close();
}

/** Removes a device; for this browser also ends its subscription. */
export async function removePushDevice(id: string, endpoint: string): Promise<void> {
  await removeDevice(id);
  const here = await currentSubscription().catch(() => null);
  if (here?.endpoint === endpoint) await here.unsubscribe().catch(() => false);
}
