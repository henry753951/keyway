import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

test.skipIf(!chrome)(
  "an early install prompt is deferred until requested, consumed once and recorded only on success",
  async () => {
    const results = await runFixture(
      `
import { captureInstallPrompt, promptInstall } from ${source("features/device-setup/store.ts")};
import { readMemory, setupMemoryKey } from ${source("features/device-setup/model.ts")};

try {
  localStorage.removeItem(setupMemoryKey);
  captureInstallPrompt();
  let calls = 0;
  function offer(outcome) {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = async () => { calls++; };
    event.userChoice = Promise.resolve({ outcome });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) throw Error("prompt was not captured");
  }
  offer("dismissed");
  if (calls !== 0) throw Error("prompt shown without a tap");
  const taps = await Promise.all([promptInstall(), promptInstall()]);
  if (taps.some(Boolean) || calls !== 1 || readMemory(localStorage).installed)
    throw Error("dismissed or repeated tap");
  offer("accepted");
  if (!(await promptInstall()) || calls !== 2 || !readMemory(localStorage).installed)
    throw Error("installation not saved");
  offer("accepted");
  window.dispatchEvent(new Event("appinstalled"));
  if (await promptInstall() || calls !== 2)
    throw Error("stale install event");
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["375,812", "820,1180", "1180,820", "1440,900"],
    );
    expect(results).toEqual(["PASS", "PASS", "PASS", "PASS"]);
  },
  fixtureTimeout(4),
);
