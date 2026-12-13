import { expect, test } from "bun:test";
import {
  browserToOpen,
  deniedHelp,
  detectDevice,
  emptyMemory,
  installStep,
  parseMemory,
  pushReachable,
  pushStep,
  readMemory,
  setupMemoryKey,
  writeMemory,
  type Device,
} from "../src/features/device-setup/model";

const ua = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  samsung:
    "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  winEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  lineIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0",
  lineAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36 Line/14.1.2/IAB",
  facebook:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0;FBBV/1;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBCR/;FBID/phone;FBLC/zh_TW;FBOP/5]",
  instagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0 (iPhone15,2; iOS 18_1; zh_TW; zh-Hant; scale=3.00; 1179x2556; 0)",
  messenger:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/480.0;FBBV/1;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1]",
  messengerAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/450.0;]",
  wechat:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x18003237) NetType/WIFI Language/zh_TW",
};

test("platform and browser come from the user agent; iPadOS is told apart by touch", () => {
  expect(detectDevice(ua.iphoneSafari, 5)).toEqual({
    platform: "ios",
    browser: "safari",
    inApp: null,
  });
  expect(detectDevice(ua.iphoneChrome, 5).browser).toBe("chrome");
  expect(detectDevice(ua.ipad, 5)).toEqual({ platform: "ios", browser: "safari", inApp: null });
  expect(detectDevice(ua.ipad, 0)).toEqual({
    platform: "desktop",
    browser: "safari",
    inApp: null,
  });
  expect(detectDevice(ua.android, 5)).toEqual({
    platform: "android",
    browser: "chrome",
    inApp: null,
  });
  expect(detectDevice(ua.samsung, 5).browser).toBe("samsung");
  expect(detectDevice(ua.macChrome, 0).browser).toBe("chrome");
  expect(detectDevice(ua.winEdge, 0).browser).toBe("edge");
  expect(detectDevice(ua.firefox, 0).browser).toBe("firefox");
});

test("in-app browsers are recognised, Messenger before Facebook", () => {
  expect(detectDevice(ua.lineIos, 5).inApp).toBe("LINE");
  expect(detectDevice(ua.lineAndroid, 5).inApp).toBe("LINE");
  expect(detectDevice(ua.facebook, 5).inApp).toBe("Facebook");
  expect(detectDevice(ua.instagram, 5).inApp).toBe("Instagram");
  expect(detectDevice(ua.messenger, 5).inApp).toBe("Messenger");
  expect(detectDevice(ua.messengerAndroid, 5).inApp).toBe("Messenger");
  expect(detectDevice(ua.wechat, 5).inApp).toBe("WeChat");
  for (const plain of [ua.iphoneSafari, ua.android, ua.macChrome, ua.winEdge, ua.firefox])
    expect(detectDevice(plain, 0).inApp).toBeNull();
  // The way out names the platform's own browser.
  expect(browserToOpen(detectDevice(ua.lineIos, 5))).toBe("Safari");
  expect(browserToOpen(detectDevice(ua.lineAndroid, 5))).toBe("Chrome");
});

test("step 1 follows the platform, the browser's install sheet and what this device saw", () => {
  const at = (agent: string, touch = 5) => detectDevice(agent, touch);
  const base = { standalone: false, installedBefore: false, canPrompt: false };
  expect(installStep({ ...base, device: at(ua.iphoneSafari) })).toBe("ios");
  expect(installStep({ ...base, device: at(ua.iphoneChrome) })).toBe("ios");
  expect(installStep({ ...base, device: at(ua.android) })).toBe("android-menu");
  expect(installStep({ ...base, device: at(ua.android), canPrompt: true })).toBe("prompt");
  expect(installStep({ ...base, device: at(ua.macChrome, 0), canPrompt: true })).toBe("prompt");
  expect(installStep({ ...base, device: at(ua.macChrome, 0) })).toBe("desktop-menu");
  expect(installStep({ ...base, device: at(ua.winEdge, 0) })).toBe("desktop-menu");
  expect(installStep({ ...base, device: at(ua.ipad, 0) })).toBe("mac-safari");
  expect(installStep({ ...base, device: at(ua.firefox, 0) })).toBe("unavailable");
  // Standalone display mode means installed; so does an install seen earlier on this device.
  expect(installStep({ ...base, device: at(ua.iphoneSafari), standalone: true })).toBe("installed");
  expect(installStep({ ...base, device: at(ua.macChrome, 0), installedBefore: true })).toBe(
    "installed",
  );
  // An in-app browser can do neither; it is sent to a real browser first.
  expect(installStep({ ...base, device: at(ua.lineIos), canPrompt: true })).toBe("open-in-browser");
});

test("step 2 is skipped once granted and subscribed, and never asks again once denied", () => {
  const key = "BPk";
  expect(pushStep({ support: "granted", publicKey: key, subscribedHere: true })).toBe("done");
  expect(pushStep({ support: "granted", publicKey: key, subscribedHere: false })).toBe("ask");
  expect(pushStep({ support: "prompt", publicKey: key, subscribedHere: false })).toBe("ask");
  expect(pushStep({ support: "denied", publicKey: key, subscribedHere: false })).toBe("denied");
  expect(pushStep({ support: "install-first", publicKey: key, subscribedHere: false })).toBe(
    "install-first",
  );
  expect(pushStep({ support: "unsupported", publicKey: key, subscribedHere: false })).toBe(
    "unavailable",
  );
  // No push keys on the server: nothing to ask for.
  expect(pushStep({ support: "prompt", publicKey: null, subscribedHere: false })).toBe(
    "unavailable",
  );
  expect(pushStep({ support: "prompt", publicKey: undefined, subscribedHere: undefined })).toBe(
    "unknown",
  );
  expect(pushStep({ support: "granted", publicKey: key, subscribedHere: undefined })).toBe(
    "unknown",
  );
  expect(pushReachable("ask")).toBe(true);
  expect(pushReachable("denied")).toBe(true);
  expect(pushReachable("install-first")).toBe(false);
});

test("memory survives a round trip, and odd or blocked storage reads as empty", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  expect(readMemory(storage)).toEqual(emptyMemory);
  const memory = { installed: true };
  writeMemory(storage, memory);
  expect(values.has(setupMemoryKey)).toBe(true);
  expect(readMemory(storage)).toEqual(memory);
  expect(parseMemory("not json")).toEqual(emptyMemory);
  expect(parseMemory('{"installed":"yes"}')).toEqual(emptyMemory);
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  expect(readMemory(blocked)).toEqual(emptyMemory);
  expect(() => writeMemory(blocked, memory)).not.toThrow();
});

test("a blocked permission is undone where this browser keeps it", () => {
  const device = (platform: Device["platform"], browser: Device["browser"]): Device => ({
    platform,
    browser,
    inApp: null,
  });
  expect(deniedHelp(device("ios", "safari"), true).join()).toContain("設定");
  expect(deniedHelp(device("android", "chrome"), true)[0]).toContain("長按");
  expect(deniedHelp(device("android", "chrome"), false)[0]).toContain("網址列");
  expect(deniedHelp(device("desktop", "safari"), false)[0]).toContain("Safari");
  expect(deniedHelp(device("desktop", "firefox"), false)[1]).toContain("已封鎖通知");
  expect(deniedHelp(device("desktop", "chrome"), true)[0]).toContain("視窗");
});
