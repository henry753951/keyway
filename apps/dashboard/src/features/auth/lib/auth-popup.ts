/**
 * GitHub / Discord sign-in and linking from the installed app (see `authWindowMode`): the
 * provider opens in a separate browser window; its landing page on Keyway hands the
 * result back to the app window and closes.
 *
 * The result travels on three paths, because the provider's pages may cut `window.opener`
 * (Cross-Origin-Opener-Policy): a BroadcastChannel, a storage event and postMessage. Each
 * message names the attempt's nonce, which only the app window holds (sessionStorage); a
 * message without the current nonce, or from another origin, is ignored.
 */

export const AUTH_CHANNEL = "keyway-auth";
const MESSAGE_TYPE = "keyway:auth-popup";
const PENDING_KEY = "keyway.auth-popup";
const RESULT_KEY = "keyway.auth-popup.result";
const NONCE = /^[A-Za-z0-9_-]{22,64}$/;
/** How long a late result (after the window closed or lost its opener) is still accepted. */
const LISTEN_MS = 10 * 60_000;

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

export type AuthPopupMessage = { type: typeof MESSAGE_TYPE; nonce: string; result: string };

/** Starts an attempt: a fresh nonce, kept in this window only. */
export function newAuthAttempt(
  storage: Storage,
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  const bytes = random(new Uint8Array(24));
  const nonce = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  try {
    storage.setItem(PENDING_KEY, nonce);
  } catch {
    // Without storage the nonce still lives in the waiting closure.
  }
  return nonce;
}

/** The result's query string, when `data` is this attempt's message; otherwise null. */
export function readAuthMessage(
  data: unknown,
  expectedNonce: string | null,
  origin?: { actual: string; expected: string },
): URLSearchParams | null {
  if (origin && origin.actual !== origin.expected) return null;
  if (!expectedNonce || !NONCE.test(expectedNonce)) return null;
  if (typeof data !== "object" || data === null) return null;
  const message = data as Partial<AuthPopupMessage>;
  if (message.type !== MESSAGE_TYPE || message.nonce !== expectedNonce) return null;
  if (typeof message.result !== "string" || message.result.length > 4096) return null;
  return new URLSearchParams(message.result);
}

/** A window about the size of a sign-in page, centred over the app window. */
export function popupFeatures(
  win: Pick<Window, "screenX" | "screenY" | "outerWidth" | "outerHeight">,
) {
  const width = 520;
  const height = 720;
  const left = Math.max(0, Math.round(win.screenX + (win.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(win.screenY + (win.outerHeight - height) / 2));
  return `popup,width=${width},height=${height},left=${left},top=${top}`;
}

/**
 * Opens the provider in a popup; when that is blocked, in a new tab. Never in this window:
 * the app window stays on Keyway. Null when the browser refused both.
 */
export function openAuthWindow(
  url: string,
  win: Pick<Window, "open" | "screenX" | "screenY" | "outerWidth" | "outerHeight"> = window,
): Window | null {
  return win.open(url, "keyway-auth", popupFeatures(win)) ?? win.open(url, "_blank");
}

/**
 * Waits for the attempt's result. `onClosed` runs once when the window is seen closed (the app
 * returns to idle); a result can still arrive afterwards, because a provider page may make an
 * open window look closed. Returns a cleanup.
 */
export function watchAuthPopup({
  nonce,
  popup,
  onResult,
  onClosed,
  win = window,
}: {
  nonce: string;
  popup: Pick<Window, "closed">;
  onResult: (result: URLSearchParams) => void;
  onClosed: () => void;
  win?: Window;
}): () => void {
  let done = false;
  let closedSeen = false;
  const channel =
    typeof BroadcastChannel === "function" ? new BroadcastChannel(AUTH_CHANNEL) : null;
  const finish = (result: URLSearchParams | null) => {
    if (!result || done) return;
    done = true;
    cleanup();
    try {
      win.sessionStorage.removeItem(PENDING_KEY);
    } catch {
      // Nothing kept.
    }
    onResult(result);
  };
  const onChannel = (event: MessageEvent<unknown>) => finish(readAuthMessage(event.data, nonce));
  const onMessage = (event: MessageEvent<unknown>) =>
    finish(
      readAuthMessage(event.data, nonce, { actual: event.origin, expected: win.location.origin }),
    );
  const onStorage = (event: StorageEvent) => {
    if (event.key !== RESULT_KEY || !event.newValue) return;
    try {
      finish(readAuthMessage(JSON.parse(event.newValue), nonce));
    } catch {
      // Not ours.
    }
  };
  channel?.addEventListener("message", onChannel);
  win.addEventListener("message", onMessage);
  win.addEventListener("storage", onStorage);
  const poll = win.setInterval(() => {
    if (closedSeen || !popup.closed) return;
    closedSeen = true;
    onClosed();
  }, 500);
  const expire = win.setTimeout(() => cleanup(), LISTEN_MS);
  function cleanup() {
    done = true;
    channel?.close();
    win.removeEventListener("message", onMessage);
    win.removeEventListener("storage", onStorage);
    win.clearInterval(poll);
    win.clearTimeout(expire);
  }
  return cleanup;
}

/**
 * On the popup's landing page (`?popup=<nonce>` from the OAuth callback): hands the result to
 * the app window and closes. When the browser keeps the window open, the parameter and any
 * app continuation are removed, so the page shows the result without continuing a sign-in a
 * second time. Returns whether this was a popup landing.
 */
export function finishAuthPopup(win: Window = window): boolean {
  const url = new URL(win.location.href);
  const nonce = url.searchParams.get("popup");
  if (!nonce) return false;
  url.searchParams.delete("popup");
  if (!NONCE.test(nonce)) {
    win.history.replaceState(null, "", url.pathname + url.search + url.hash);
    return false;
  }
  const result = new URLSearchParams(url.searchParams);
  result.delete("returnTo");
  const message: AuthPopupMessage = { type: MESSAGE_TYPE, nonce, result: result.toString() };
  try {
    const channel = new BroadcastChannel(AUTH_CHANNEL);
    channel.postMessage(message);
    channel.close();
  } catch {
    // Older browsers: the other paths remain.
  }
  try {
    win.localStorage.setItem(RESULT_KEY, JSON.stringify(message));
    win.localStorage.removeItem(RESULT_KEY);
  } catch {
    // Storage blocked.
  }
  try {
    win.opener?.postMessage(message, win.location.origin);
  } catch {
    // Opener gone.
  }
  url.searchParams.delete("returnTo");
  win.history.replaceState(null, "", url.pathname + url.search + url.hash);
  win.close();
  return true;
}
