import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const dashboard = new URL("../", import.meta.url);
const text = (file: string) => readFileSync(new URL(file, dashboard), "utf8");
const html = text("index.html");
const manifest = JSON.parse(text("public/app/manifest.json"));

test("the installable app has one stable identity and launches in the dashboard scope", () => {
  expect(manifest).toMatchObject({
    id: "/",
    name: "Keyway",
    short_name: "Keyway",
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "zh-Hant",
  });
  expect(html).toContain('rel="manifest" href="/app/manifest.json"');
  expect(html).toContain(`name="theme-color" content="${manifest.theme_color}"`);
  for (const name of ["apple-mobile-web-app-capable", "mobile-web-app-capable"])
    expect(html).toContain(`name="${name}" content="yes"`);
  for (const name of ["apple-mobile-web-app-title", "application-name"])
    expect(html).toContain(`name="${name}" content="${manifest.short_name}"`);
});

function checkPng(path: string, size: number) {
  const png = readFileSync(new URL("public" + path, dashboard));
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(png.toString("ascii", 12, 16)).toBe("IHDR");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
}

test("regular, adaptive and Apple icons resolve to real images of the advertised sizes", () => {
  for (const [size, purpose] of [
    [192, "any"],
    [512, "any"],
    [512, "maskable"],
  ] as const) {
    const src = `/app/icon-${size}.png`;
    expect(manifest.icons).toContainEqual({
      src,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose,
    });
    checkPng(src, size);
  }
  expect(html).toContain('rel="apple-touch-icon" sizes="180x180" href="/app/apple-touch-icon.png"');
  checkPng("/app/apple-touch-icon.png", 180);
  expect(manifest.icons).toContainEqual({
    src: "/app/icon.svg",
    sizes: "any",
    type: "image/svg+xml",
    purpose: "any",
  });
  expect(text("public/app/icon.svg")).toContain('viewBox="0 0 512 512"');
});

test("install and activate wait for the push worker without intercepting identity traffic", async () => {
  const handlers = new Map<string, (event: { waitUntil: (work: Promise<void>) => void }) => void>();
  const events: string[] = [];
  const self = {
    addEventListener(
      type: string,
      handler: (event: { waitUntil: (work: Promise<void>) => void }) => void,
    ) {
      handlers.set(type, handler);
    },
    skipWaiting: async () => {
      events.push("skipWaiting");
    },
    clients: {
      claim: async () => {
        events.push("claim");
      },
    },
  };
  runInNewContext(text("public/notifications-sw.js"), { self, URL });
  expect(handlers.has("fetch")).toBe(false);
  expect(handlers.has("push")).toBe(true);
  expect(handlers.has("notificationclick")).toBe(true);
  for (const type of ["install", "activate"]) {
    const tasks: Promise<void>[] = [];
    handlers.get(type)!({ waitUntil: (work) => tasks.push(work) });
    expect(tasks.length).toBe(1);
    await Promise.all(tasks);
  }
  expect(events).toEqual(["skipWaiting", "claim"]);
});
