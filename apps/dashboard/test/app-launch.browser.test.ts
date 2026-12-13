import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

const dsm = "https://nas.example.test/";
const drive = "https://nas.example.test/drive/?view=files#recent";
const photos = "https://nas.example.test/photos/";

test.skipIf(!chrome)(
  "iOS home-screen app links keep their HTTPS href and request Safari on click",
  async () => {
    const sizes = ["375,812", "820,1180", "1180,820", "1440,900"];
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { AppLaunchLink, AppLaunchRow } from ${source("components/app-launch-link.tsx")};

const media = window.matchMedia.bind(window);
let standalone = true;
window.matchMedia = (query) => query === "(display-mode: standalone)"
  ? { matches: standalone }
  : media(query);
Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
Object.defineProperty(navigator, "standalone", { configurable: true, value: false });

const dsm = ${JSON.stringify(dsm)};
const drive = ${JSON.stringify(drive)};
const photos = ${JSON.stringify(photos)};
let opened = 0;
const root = createRoot(document.getElementById("root"));
flushSync(() => root.render(
  <ul>
    <li><AppLaunchLink href={dsm} target="_blank" rel="noopener noreferrer" onClick={() => opened++}>DSM</AppLaunchLink></li>
    <AppLaunchRow href={drive} title={<span>Drive</span>} />
    <AppLaunchRow href={photos} title="Photos" sameTab />
    <li><AppLaunchLink href="/apps">Portal</AppLaunchLink></li>
  </ul>
));

const [dsmLink, driveLink, photosLink, internalLink] = document.querySelectorAll("a");
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const click = (target, options = {}) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

// Observe whether React cancelled the click, then suppress any native link navigation.
let prevented;
const observe = (event) => {
  prevented = event.defaultPrevented;
  event.preventDefault();
};
document.addEventListener("click", observe);
check(dsmLink.getAttribute("href") === dsm && dsmLink.target === "_blank", "DSM link attributes");
check(driveLink.getAttribute("href") === drive && driveLink.target === "_blank", "Drive link attributes");
check(photosLink.getAttribute("href") === photos && photosLink.target === "", "Photos link attributes");
click(internalLink);
check(!prevented && internalLink.getAttribute("href") === "/apps", "Portal link stays native");

Object.defineProperty(navigator, "userAgent", { value: "Macintosh", configurable: true });
click(dsmLink);
check(!prevented, "desktop click stays native");
click(dsmLink, { button: 1 });
check(!prevented, "desktop middle click stays native");
Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
click(dsmLink, { metaKey: true });
check(!prevented, "modified click stays native");
check(click(dsmLink) && prevented, "DSM click requested Safari");
check(click(driveLink.querySelector("span")) && prevented, "Drive row click requested Safari");

standalone = false;
Object.defineProperty(navigator, "standalone", { value: true });
check(click(photosLink) && prevented, "Photos uses navigator.standalone");
check(opened === 4, "existing app-open callback ran");
document.body.dataset.result = failures.length ? failures.join(" | ") : "PASS";
`,
      sizes,
      [`x-safari-${dsm}`, `x-safari-${drive}`, `x-safari-${photos}`],
    );
    expect(results).toEqual(sizes.map(() => "PASS"));
  },
  fixtureTimeout(4),
);
