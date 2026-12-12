import { afterEach, expect, test } from "bun:test";
import {
  getNotificationSettings,
  saveNotificationSettings,
} from "../src/features/notifications/client";
import { guessDeviceLabel } from "../src/features/notifications/push";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const settings = {
  categories: [
    {
      category: "security",
      label: "安全",
      hint: "新裝置登入",
      required: ["inbox"],
      unavailable: [],
      channels: { inbox: true, push: false },
    },
  ],
  quietHours: { start: 1320, end: 420, timeZone: "Asia/Taipei" },
  push: { publicKey: null },
  devices: [],
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

test("settings are parsed at the trust boundary and saved with one PUT", async () => {
  const sent: { method: string | undefined; body: unknown }[] = [];
  globalThis.fetch = async (_input, init) => {
    sent.push({ method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
    return json(settings);
  };
  const loaded = await getNotificationSettings();
  expect(loaded.categories[0]?.required).toEqual(["inbox"]);
  expect(loaded.quietHours?.start).toBe(1320);
  await saveNotificationSettings({
    preferences: [{ category: "security", channel: "push", enabled: true }],
  });
  expect(sent.at(-1)).toEqual({
    method: "PUT",
    body: { preferences: [{ category: "security", channel: "push", enabled: true }] },
  });
  globalThis.fetch = async () => json({ ...settings, categories: [{ category: "nope" }] });
  await expect(getNotificationSettings()).rejects.toThrow();
});

test("a new device gets a recognisable default name", () => {
  expect(
    guessDeviceLabel(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    ),
  ).toBe("Safari · iPhone");
  expect(
    guessDeviceLabel(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    ),
  ).toBe("Chrome · macOS");
  expect(guessDeviceLabel("curl/8")).toBe("瀏覽器");
});
