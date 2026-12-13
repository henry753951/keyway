import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const chrome = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  Bun.which("chromium"),
  Bun.which("google-chrome"),
].find((path): path is string => Boolean(path && existsSync(path)));

test.skipIf(!chrome)(
  "username settings sheet adapts to desktop/mobile and retries only refresh without reloading",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "keyway-username-refresh-"));
    const dashboard = fileURLToPath(new URL("../", import.meta.url));
    const entry = join(directory, "fixture.tsx");
    let mutationCount = 0;
    let refreshCount = 0;
    let documentCount = 0;
    let browser: ReturnType<typeof Bun.spawn> | undefined;
    let server: ReturnType<typeof Bun.serve> | undefined;
    try {
      await writeFile(
        entry,
        `
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { UsernameEditor } from ${JSON.stringify(join(dashboard, "src/features/account/components/username-editor.tsx"))};
import { AccountPage } from ${JSON.stringify(join(dashboard, "src/features/account/pages/account-page.tsx"))};
import { ReauthProvider } from ${JSON.stringify(join(dashboard, "src/features/account/reauth/reauth-context.tsx"))};
import { TooltipProvider } from ${JSON.stringify(join(dashboard, "src/components/ui/tooltip.tsx"))};
function Fixture() {
  const [label, setLabel] = useState("member");
  const account = new URLSearchParams(location.search).has("account");
  const refresh = async () => {
    const response = await fetch("/refresh");
    if (!response.ok) throw new Error("refresh failed");
    setLabel((await response.json()).username);
  };
  return <TooltipProvider><ReauthProvider userId="test-user">
    {account ? <AccountPage me={{ id: "test-user", username: label, displayName: "Member", email: "member@example.test", status: "ACTIVE", roles: ["member"], recoveryRequired: false }} goTo={() => { throw new Error("Unexpected navigation"); }} onMeChanged={refresh} /> : <>
    <button id="stable-focus">Focus anchor</button><output>{label}</output>
    <UsernameEditor username="member" onChanged={refresh} /></>}
  </ReauthProvider></TooltipProvider>;
}
const root = document.getElementById("root");
createRoot(root).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Fixture /></QueryClientProvider>);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition) => {
  const deadline = Date.now() + 5000;
  while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + condition.toString()); await new Promise(resolve => setTimeout(resolve, 10)); }
};
try {
  const account = new URLSearchParams(location.search).has("account");
  if (account) {
    await wait(() => document.querySelector('a[href="#username"]'));
    check(!document.querySelector("form, input"), "summary must not display an editor");
    document.querySelector('a[href="#username"]').click();
    await wait(() => document.querySelector('[role="dialog"] input'));
    // One floating card: centred from 640 px, a bottom sheet on phones (the shared dialog surface).
    const sheet = document.querySelector('[data-slot="sheet-content"]');
    check(matchMedia("(min-width: 640px)").matches ? sheet.classList.contains("sheet-center") : sheet.classList.contains("rounded-t-[28px]"), "the editor must use the shared floating surface");
    check(document.querySelectorAll("form").length === 1, "sheet must not nest forms");
  }
  await wait(() => document.querySelector("input"));
  const form = document.querySelector("form");
  const input = form.querySelector("input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "renamed");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(() => !form.querySelector('button[type="submit"]').disabled);
  const focus = account ? document.querySelector('[data-slot="sheet-title"]') : document.getElementById("stable-focus");
  if (account) focus.tabIndex = -1;
  focus.focus();
  form.requestSubmit();
  await wait(() => form.querySelector('[role="alert"]') && !form.querySelector('button[type="submit"]').disabled);
  check(input.disabled, "saved value must not be edited during refresh recovery");
  check(form.querySelector('button[type="submit"]').textContent.includes("重新載入帳號資料"), "retry must reload account data");
  check(document.activeElement === focus, "failed refresh moved existing focus");
  form.requestSubmit();
  if (account) {
    await wait(() => !document.querySelector('[role="dialog"]') && document.querySelector('a[href="#username"]').textContent.includes("renamed"));
    check(!document.querySelector("form, input"), "success must return to the clean summary");
    await wait(() => document.activeElement === document.querySelector('a[href="#username"]'));
    check(!location.hash, "opening the sheet must preserve the route");
  } else {
    await wait(() => document.querySelector("output").textContent === "renamed" && !form.querySelector('button[type="submit"]').disabled);
    check(document.querySelector("form") === form, "retry replaced the mounted form");
    check(document.activeElement === focus, "successful retry moved existing focus");
  }
  check(document.getElementById("root") === root, "retry replaced the page");
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      );
      const bundle = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        plugins: [
          {
            name: "dashboard-resolution",
            setup(build) {
              build.onResolve({ filter: /^@\// }, ({ path }) => ({
                path: Bun.resolveSync(`./src/${path.slice(2)}`, dashboard),
              }));
              build.onResolve(
                { filter: /^(react|react-dom|@tanstack\/react-query)(\/|$)/ },
                ({ path }) => ({
                  path: Bun.resolveSync(path, dashboard),
                }),
              );
            },
          },
        ],
      });
      expect(bundle.success).toBe(true);
      const javascript = await bundle.outputs[0]!.text();
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === "/fixture.js")
            return new Response(javascript, { headers: { "content-type": "text/javascript" } });
          if (path === "/api/v1/me/username") {
            mutationCount++;
            expect(await request.json()).toEqual({
              username: "renamed",
              expectedUsername: "member",
            });
            return Response.json({ ok: true });
          }
          if (path === "/refresh") {
            refreshCount++;
            return refreshCount === 1
              ? Response.json({}, { status: 503 })
              : Response.json({ username: "renamed" });
          }
          if (path !== "/") return new Response(null, { status: 404 });
          documentCount++;
          return new Response(
            '<!doctype html><html><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
            { headers: { "content-type": "text/html" } },
          );
        },
      });
      for (const size of [null, "1280,900", "390,844"]) {
        mutationCount = refreshCount = documentCount = 0;
        browser = Bun.spawn(
          [
            chrome!,
            "--headless",
            "--no-sandbox",
            "--no-first-run",
            "--disable-extensions",
            `--user-data-dir=${join(directory, "profile")}`,
            "--dump-dom",
            "--virtual-time-budget=10000",
            ...(size ? [`--window-size=${size}`] : []),
            `${server.url.href}${size ? "?account" : ""}`,
          ],
          { stdout: "pipe", stderr: "ignore" },
        );
        const html = await new Response(browser.stdout).text();
        expect(await browser.exited).toBe(0);
        expect(html.match(/data-result="([^"]*)"/)?.[1]).toBe("PASS");
        expect({ mutationCount, refreshCount, documentCount }).toEqual({
          mutationCount: 1,
          refreshCount: 2,
          documentCount: 1,
        });
      }
    } finally {
      browser?.kill();
      server?.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);
