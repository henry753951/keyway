import { expect, test } from "bun:test";
import { safariAppHref } from "../src/lib/app-launch";

const origin = "https://portal.example.test";
const external = "https://apps.example.test/drive?view=files#recent";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const ipad = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)";
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const android = "Mozilla/5.0 (Linux; Android 15)";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

test.each([
  ["iPhone", iphone, 5, true, true],
  ["iPhone browser tab", iphone, 5, false, false],
  ["iPad", ipad, 5, true, true],
  ["iPad with a Mac UA", mac, 5, true, true],
  ["iPad browser tab with a Mac UA", mac, 5, false, false],
  ["Mac web app", mac, 0, true, false],
  ["Android home screen", android, 5, true, false],
  ["Windows with touch", windows, 5, true, false],
] as const)(
  "%s only hands off from iOS standalone",
  (_name, userAgent, maxTouchPoints, standalone, opensSafari) => {
    expect(safariAppHref(external, { origin, userAgent, maxTouchPoints, standalone })).toBe(
      opensSafari ? `x-safari-${external}` : undefined,
    );
  },
);

test.each([
  [external, `x-safari-${external}`],
  ["http://apps.example.test/", "x-safari-http://apps.example.test/"],
  ["//apps.example.test/photos", "x-safari-https://apps.example.test/photos"],
  ["https://portal.example.test:443/apps", undefined],
  ["https://portal.example.test:8443/", "x-safari-https://portal.example.test:8443/"],
  ["/apps", undefined],
  ["#apps", undefined],
  ["mailto:lab@example.test", undefined],
  ["blob:https://apps.example.test/file", undefined],
  ["https://[", undefined],
] as const)("%s respects the scheme and origin boundary", (href, expected) => {
  expect(
    safariAppHref(href, { origin, userAgent: iphone, maxTouchPoints: 5, standalone: true }),
  ).toBe(expected);
});
