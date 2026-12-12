import { expect, test } from "bun:test";
import {
  AUTH_CHANNEL,
  finishAuthPopup,
  newAuthAttempt,
  openAuthWindow,
  popupFeatures,
  readAuthMessage,
  watchAuthPopup,
} from "../src/features/auth/lib/auth-popup";
import { readOAuthResult } from "../src/features/auth/lib/oauth-result";
import { authWindowMode } from "../src/lib/display-mode";

const chromeMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const edgeWindows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0";
const safariMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const iphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const iphoneChrome =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const android =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const nonce = "abcdefghijklmnopqrstuvwxyz012345";
const message = (overrides: Record<string, unknown> = {}) => ({
  type: "keyway:auth-popup",
  nonce,
  result: "signed_in=github",
  ...overrides,
});

test("only installed Chromium apps use a popup; tabs and Apple web apps stay in the window", () => {
  expect(authWindowMode({ standalone: false, userAgent: chromeMac })).toBe("window");
  expect(authWindowMode({ standalone: true, userAgent: chromeMac })).toBe("popup");
  expect(authWindowMode({ standalone: true, userAgent: edgeWindows })).toBe("popup");
  expect(authWindowMode({ standalone: true, userAgent: android })).toBe("popup");
  // Apple's web apps keep their own cookies apart from Safari, where a popup opens.
  expect(authWindowMode({ standalone: true, userAgent: safariMac })).toBe("window");
  expect(authWindowMode({ standalone: true, userAgent: iphone })).toBe("window");
  expect(authWindowMode({ standalone: true, userAgent: iphoneChrome })).toBe("window");
});

test("a result counts only with this attempt's nonce, type and origin", () => {
  expect(readAuthMessage(message(), nonce)?.get("signed_in")).toBe("github");
  expect(readAuthMessage(message(), null)).toBeNull();
  expect(readAuthMessage(message({ nonce: `${nonce}x` }), nonce)).toBeNull();
  expect(readAuthMessage(message({ type: "other" }), nonce)).toBeNull();
  expect(readAuthMessage(message({ result: 5 }), nonce)).toBeNull();
  expect(readAuthMessage(message({ result: "x".repeat(5000) }), nonce)).toBeNull();
  expect(readAuthMessage("signed_in=github", nonce)).toBeNull();
  expect(readAuthMessage(message({ nonce: "short" }), "short")).toBeNull();
  const origin = "https://keyway.example.com";
  expect(readAuthMessage(message(), nonce, { actual: origin, expected: origin })).not.toBeNull();
  expect(
    readAuthMessage(message(), nonce, { actual: "https://evil.example", expected: origin }),
  ).toBeNull();
});

test("each attempt has a fresh nonce kept in this window", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const first = newAuthAttempt(storage);
  const second = newAuthAttempt(storage);
  expect(first).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(first).not.toBe(second);
  expect(store.get("keyway.auth-popup")).toBe(second);
  // Blocked storage does not stop the attempt.
  const broken = {
    getItem: () => null,
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {},
  };
  expect(newAuthAttempt(broken)).toMatch(/^[A-Za-z0-9_-]{32}$/);
});

test("a blocked popup falls back to a new tab, never this window", () => {
  const calls: string[] = [];
  const fakeWindow = { closed: false } as Window;
  const win = (answers: (Window | null)[]) => ({
    screenX: 100,
    screenY: 50,
    outerWidth: 1200,
    outerHeight: 900,
    open: (_url?: string | URL, target?: string) => {
      calls.push(target ?? "");
      return answers.shift() ?? null;
    },
  });
  expect(popupFeatures(win([]))).toBe("popup,width=520,height=720,left=440,top=140");
  expect(openAuthWindow("https://github.com/login", win([fakeWindow]))).toBe(fakeWindow);
  expect(calls).toEqual(["keyway-auth"]);
  calls.length = 0;
  expect(openAuthWindow("https://github.com/login", win([null, fakeWindow]))).toBe(fakeWindow);
  expect(calls).toEqual(["keyway-auth", "_blank"]);
  expect(openAuthWindow("https://github.com/login", win([null, null]))).toBeNull();
});

/** Just enough of a window for the waiting side. */
function fakeAppWindow() {
  const target = new EventTarget();
  const timers: (() => void)[] = [];
  return {
    win: Object.assign(target, {
      location: { origin: "https://keyway.example.com" },
      sessionStorage: { removeItem: () => {} },
      setInterval: (callback: () => void) => timers.push(callback),
      clearInterval: () => {},
      setTimeout: () => 0,
      clearTimeout: () => {},
    }) as unknown as Window,
    tick: () => timers.forEach((callback) => callback()),
  };
}

test("the app window takes the result once, from any path, and goes idle when the popup closes", async () => {
  const { win, tick } = fakeAppWindow();
  const popup = { closed: false };
  const results: string[] = [];
  let idle = 0;
  const stop = watchAuthPopup({
    nonce,
    popup,
    win,
    onResult: (result) => results.push(result.toString()),
    onClosed: () => idle++,
  });
  // Another origin, or another attempt, is ignored.
  win.dispatchEvent(
    new MessageEvent("message", { data: message(), origin: "https://evil.example" }),
  );
  win.dispatchEvent(
    new MessageEvent("message", {
      data: message({ nonce: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }),
      origin: "https://keyway.example.com",
    }),
  );
  popup.closed = true;
  tick();
  tick();
  expect(idle).toBe(1);
  // A late result (the provider made the window look closed) still completes.
  const channel = new BroadcastChannel(AUTH_CHANNEL);
  channel.postMessage(message({ result: "linked=github" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  win.dispatchEvent(
    new MessageEvent("message", { data: message(), origin: "https://keyway.example.com" }),
  );
  channel.close();
  stop();
  expect(results).toEqual(["linked=github"]);
  expect(readOAuthResult(new URLSearchParams(results[0]))).toEqual({
    kind: "linked",
    provider: "github",
  });
});

test("the storage event path also carries the result", () => {
  const { win } = fakeAppWindow();
  const results: string[] = [];
  const stop = watchAuthPopup({
    nonce,
    popup: { closed: false },
    win,
    onResult: (result) => results.push(result.toString()),
    onClosed: () => {},
  });
  const storage = (key: string, value: string) => {
    const event = new Event("storage") as StorageEvent;
    Object.assign(event, { key, newValue: value });
    win.dispatchEvent(event);
  };
  storage("other", JSON.stringify(message()));
  storage("keyway.auth-popup.result", "not json");
  storage("keyway.auth-popup.result", JSON.stringify(message({ result: "mfa=required" })));
  stop();
  expect(results).toEqual(["mfa=required"]);
});

test("the popup's landing page reports, drops the continuation and closes", () => {
  let href = `https://keyway.example.com/?signed_in=github&returnTo=https%3A%2F%2Fkeyway.example.com%2Finteraction%2Fx&popup=${nonce}`;
  const posted: unknown[] = [];
  let closed = false;
  const win = {
    location: {
      get href() {
        return href;
      },
      origin: "https://keyway.example.com",
    },
    history: {
      replaceState: (_s: unknown, _t: string, url: string) =>
        (href = `https://keyway.example.com${url}`),
    },
    localStorage: { setItem: () => {}, removeItem: () => {} },
    opener: { postMessage: (data: unknown, origin: string) => posted.push([data, origin]) },
    close: () => (closed = true),
  } as unknown as Window;
  expect(finishAuthPopup(win)).toBe(true);
  expect(closed).toBe(true);
  expect(posted).toEqual([
    [
      { type: "keyway:auth-popup", nonce, result: "signed_in=github" },
      "https://keyway.example.com",
    ],
  ]);
  // If the browser keeps the window, it shows the result without continuing the sign-in.
  expect(href).toBe("https://keyway.example.com/?signed_in=github");

  href = "https://keyway.example.com/?signed_in=github";
  expect(finishAuthPopup(win)).toBe(false);
  href = "https://keyway.example.com/?signed_in=github&popup=bad";
  closed = false;
  expect(finishAuthPopup(win)).toBe(false);
  expect(closed).toBe(false);
  expect(href).toBe("https://keyway.example.com/?signed_in=github");
});

test("a re-verification round trip reports its provider or why it failed", () => {
  expect(readOAuthResult(new URLSearchParams("reauthed=github"))).toEqual({
    kind: "reauthed",
    provider: "github",
  });
  expect(
    readOAuthResult(new URLSearchParams("oauth_error=wrong_account&provider=discord")),
  ).toEqual({ kind: "error", message: "這不是連結到你帳號的 Discord 帳號，請改用已連結的帳號。" });
});
