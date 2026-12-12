import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AppRoutesOverview } from "../src/features/app-routes/client";

const chrome = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  Bun.which("chromium"),
  Bun.which("google-chrome"),
].find((path): path is string => Boolean(path && existsSync(path)));

test.skipIf(!chrome)(
  "a route page polls only while a gateway is behind, and refreshes keep an input draft",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "keyway-app-routes-refresh-"));
    const dashboard = fileURLToPath(new URL("../", import.meta.url));
    const entry = join(directory, "fixture.tsx");
    const routeId = "00000000-0000-4000-8000-000000000001";
    const appId = "00000000-0000-4000-8000-0000000000a1";
    /** The gateways at each stage: behind on v3 for a minute, then caught up, then gone. */
    const syncFor = (stage: string): AppRoutesOverview["sync"] => ({
      cursor: stage,
      configVersion: 3,
      configAt: new Date(Date.now() - 60_000).toISOString(),
      generation: 9,
      agents: [
        {
          agentId: "current",
          online: stage !== "offline",
          appliedVersion: stage === "waiting" ? 2 : 3,
          accessGeneration: 9,
          lastSeenAt: new Date(Date.now() - (stage === "offline" ? 180_000 : 0)).toISOString(),
          lastError: null,
          routeErrors: [],
          agentVersion: null,
        },
      ],
      notServed: [],
    });
    const data: AppRoutesOverview = {
      configured: true,
      wanConfigured: false,
      wanAddress: null,
      allowAnyUpstream: true,
      suffix: "apps.example.test",
      internalSuffix: null,
      zonesEnabled: false,
      zonesAllowed: false,
      namespace: "",
      infraSuffix: null,
      roles: [],
      networks: [],
      customHosts: [],
      routes: [
        {
          id: routeId,
          revision: 1,
          applicationId: appId,
          name: "Example",
          hostnameLabel: "example",
          zone: "LAB",
          namespace: "",
          customHost: null,
          hostname: "example.apps.example.test",
          ingress: "INTERNAL",
          upstream: { scheme: "http", host: "192.0.2.10", port: 8080, insecure: false },
          enabled: true,
          accessPolicy: {
            mode: "SIGN_IN",
            members: { enabled: true, rolesOnly: false },
            externals: { enabled: false },
          },
          access: "SSO",
          accessRoles: [],
          sourceAllowlist: [],
          listed: false,
          directoryRoles: [],
          category: "未分類",
          rules: [],
          tokenHeader: null,
          lease: null,
          updatedAt: new Date().toISOString(),
        },
      ],
      gateways: [
        {
          agentId: "current",
          online: true,
          lastSeenAt: new Date().toISOString(),
          appliedVersion: 2,
          lastError: null,
          certificateNotAfter: null,
          agentVersion: null,
        },
      ],
      sync: syncFor("waiting"),
    };
    const adminApps = [
      {
        id: appId,
        slug: "example",
        name: "Example",
        description: "",
        category: "未分類",
        type: "FORWARD_AUTH",
        url: "https://example.apps.example.test/",
        managedBy: "app-route",
        enabled: true,
        listed: false,
        requiresNasAccount: false,
        oidcClientId: null,
        roles: [],
        directoryRoles: [],
        sortOrder: 0,
        iconId: null,
        iconPreset: null,
        owner: null,
        mine: false,
        section: "category",
        maintenance: null,
        links: [],
        updatedAt: new Date().toISOString(),
      },
    ];
    let stage = "waiting";
    const gets = { waiting: 0, applied: 0, offline: 0, concurrent: 0 };
    const patches: unknown[] = [];
    let documentCount = 0;
    let unexpectedRequests = 0;
    let browser: ReturnType<typeof Bun.spawn> | undefined;
    let server: ReturnType<typeof Bun.serve> | undefined;
    try {
      await writeFile(
        entry,
        `
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from ${JSON.stringify(join(dashboard, "src/lib/query-client.ts"))};
import { CatalogPage } from ${JSON.stringify(join(dashboard, "src/features/catalog/catalog-page.tsx"))};
import { ReauthProvider } from ${JSON.stringify(join(dashboard, "src/features/account/reauth/reauth-context.tsx"))};
import { TooltipProvider } from ${JSON.stringify(join(dashboard, "src/components/ui/tooltip.tsx"))};
const seed = ${JSON.stringify(data)};
queryClient.setQueryData(["admin", "app-routes"], seed);
queryClient.setQueryData(["admin", "apps"], ${JSON.stringify(adminApps)});
queryClient.setQueryData(["admin", "app-categories"], ["未分類"]);
queryClient.setDefaultOptions({ queries: { retry: false, refetchOnWindowFocus: false } });
const originalInterval = window.setInterval.bind(window);
let pollingTimers = 0;
window.setInterval = (callback, delay, ...args) => {
  if (delay === 5000) pollingTimers++;
  return originalInterval(callback, delay === 5000 ? 50 : delay, ...args);
};
let routeReads = 0;
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (String(input) === "/api/v1/admin/app-routes") routeReads++;
  return originalFetch(input, init);
};
const refetch = () => queryClient.refetchQueries({ queryKey: ["admin", "app-routes"], exact: true });
const root = document.getElementById("root");
createRoot(root).render(<QueryClientProvider client={queryClient}><TooltipProvider><ReauthProvider userId="admin"><CatalogPage base="/admin/routes" goTo={() => {}} viewer={{ id: "admin", isAdmin: true }} /></ReauthProvider></TooltipProvider></QueryClientProvider>);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async condition => {
  const deadline = Date.now() + 5000;
  while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + condition.toString()); await new Promise(resolve => setTimeout(resolve, 10)); }
};
try {
  await wait(() => root.textContent.includes("閘道尚未同步"));
  check(root.textContent.includes("連線") && root.textContent.includes("規則") && root.textContent.includes("同步"), "entry page lacks its tabs and route sections");
  const editorLink = [...document.querySelectorAll("a")].find(a => a.textContent.startsWith("網址"));
  check(editorLink, "route settings link missing");
  editorLink.click();
  await wait(() => document.getElementById("route-host"));
  const input = document.getElementById("route-host");
  // The surface holding the draft. Several surfaces exist (shell and catalog) and an exiting one
  // may still be in the DOM right after navigation, so take the one around the input.
  const surface = input.closest("[data-view-key]");
  const form = input.closest("form");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "unsaved-draft");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(() => !form.querySelector('button[type="submit"]').disabled);
  input.focus();
  await fetch("/fixture-stage/applied");
  await wait(() => root.textContent.includes("已生效") && queryClient.getQueryData(["admin", "app-routes"]).gateways[0].appliedVersion === 3);
  check(input.value === "unsaved-draft", "applied heartbeat overwrote draft");
  // Every gateway holds the newest version: polling stops (the timer runs every 50 ms here).
  const readsWhenApplied = routeReads;
  await new Promise(resolve => setTimeout(resolve, 400));
  check(routeReads === readsWhenApplied, "kept polling after every gateway applied: " + (routeReads - readsWhenApplied));
  // Later reads (a refresh, a save) still keep the draft.
  await fetch("/fixture-stage/offline");
  await refetch();
  await wait(() => root.textContent.includes("閘道離線") && !queryClient.getQueryData(["admin", "app-routes"]).gateways[0].online);
  check(document.getElementById("route-host") === input, "polling replaced input");
  check(input.closest("form") === form, "polling replaced form");
  check(document.getElementById("route-host").closest("[data-view-key]") === surface, "polling replaced route surface");
  check(document.getElementById("root") === root, "polling replaced root");
  check(input.value === "unsaved-draft", "offline heartbeat overwrote draft");
  check(document.activeElement === input, "polling moved input focus");
  await fetch("/fixture-stage/concurrent");
  await refetch();
  await wait(() => queryClient.getQueryData(["admin", "app-routes"]).routes[0].revision === 2);
  check(document.getElementById("route-host") === input, "concurrent revision replaced input");
  check(input.value === "unsaved-draft", "concurrent revision overwrote draft");
  form.requestSubmit();
  // A new address stops the old one at once, so it is confirmed before saving.
  await wait(() => [...document.querySelectorAll('[role="alertdialog"] button')].some(b => b.textContent === "儲存"));
  [...document.querySelectorAll('[role="alertdialog"] button')].find(b => b.textContent === "儲存").click();
  await wait(() => form.querySelector('[role="alert"]') && !form.querySelector('button[type="submit"]').disabled);
  check(document.getElementById("route-host") === input, "409 replaced input");
  check(input.closest("form") === form, "409 replaced form");
  check(input.value === "unsaved-draft", "409 discarded draft");
  check(queryClient.getQueryData(["admin", "app-routes"]).routes[0].revision === 2, "409 overwrote cached server revision");
  check(pollingTimers === 1, "expected exactly one route polling timer");
  check(location.pathname === ${JSON.stringify(`/admin/routes/a/${appId}`)}, "polling navigated away");
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      );
      // Keep build plugins and their module resolution out of the shared bun:test process.
      const buildScript = join(directory, "build.mjs");
      const output = join(directory, "fixture.js");
      await writeFile(
        buildScript,
        `
const [entry, dashboard, output] = process.argv.slice(2);
const bundle = await Bun.build({
  entrypoints: [entry],
  target: "browser",
  plugins: [{
    name: "dashboard-resolution",
    setup(build) {
      build.onResolve({ filter: new RegExp("^@/") }, ({ path }) => ({
        path: Bun.resolveSync("./src/" + path.slice(2), dashboard),
      }));
      build.onResolve({ filter: new RegExp("^(react|react-dom|@tanstack/react-query)(/|$)") }, ({ path }) => ({
        path: Bun.resolveSync(path, dashboard),
      }));
    },
  }],
});
if (!bundle.success) throw new AggregateError(bundle.logs, "Fixture build failed");
await Bun.write(output, bundle.outputs[0]);
`,
      );
      const build = Bun.spawn(
        [process.execPath, "--no-env-file", buildScript, entry, dashboard, output],
        { stdout: "ignore", stderr: "pipe" },
      );
      const buildError = await new Response(build.stderr).text();
      expect(await build.exited, buildError).toBe(0);
      const javascript = await readFile(output, "utf8");
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === "/fixture.js")
            return new Response(javascript, { headers: { "content-type": "text/javascript" } });
          if (
            path === "/fixture-stage/applied" ||
            path === "/fixture-stage/offline" ||
            path === "/fixture-stage/concurrent"
          ) {
            stage = path.split("/").at(-1)!;
            return new Response(null, { status: 204 });
          }
          if (path === "/api/v1/admin/app-routes/sync" && request.method === "GET") {
            const current = syncFor(stage);
            // The long poll: unchanged answers 204 after a moment.
            if (new URL(request.url).searchParams.get("since") === current.cursor)
              return new Response(null, { status: 204 });
            return Response.json(current);
          }
          if (path === "/api/v1/admin/app-routes" && request.method === "GET") {
            gets[stage as keyof typeof gets]++;
            return Response.json({
              ...data,
              sync: syncFor(stage),
              routes: data.routes.map((route) =>
                stage === "concurrent" ? { ...route, revision: 2, name: "Remote edit" } : route,
              ),
              gateways: [
                {
                  ...data.gateways[0],
                  appliedVersion: stage === "waiting" ? 2 : 3,
                  online: stage !== "offline",
                  lastSeenAt: new Date(
                    Date.now() - (stage === "offline" ? 180_000 : 0),
                  ).toISOString(),
                },
              ],
            });
          }
          if (path === "/api/v1/admin/apps" && request.method === "GET")
            return Response.json(adminApps);
          if (path === "/api/v1/admin/app-categories" && request.method === "GET")
            return Response.json({ categories: ["未分類"] });
          if (path === `/api/v1/admin/app-routes/${routeId}` && request.method === "PATCH") {
            patches.push(await request.json());
            return Response.json({ error: "route_revision_conflict" }, { status: 409 });
          }
          if (path === `/admin/routes/a/${appId}`) {
            documentCount++;
            return new Response(
              '<!doctype html><html><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
              { headers: { "content-type": "text/html" } },
            );
          }
          if (path !== "/favicon.ico") unexpectedRequests++;
          return new Response(null, { status: 404 });
        },
      });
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
          `${server.url.origin}/admin/routes/a/${appId}`,
        ],
        { stdout: "pipe", stderr: "ignore" },
      );
      const html = await new Response(browser.stdout).text();
      expect(await browser.exited).toBe(0);
      expect(html.match(/data-result="([^"]*)"/)?.[1]).toBe("PASS");
      expect(gets.waiting).toBeGreaterThan(0);
      expect(gets.applied).toBeGreaterThan(0);
      expect(gets.offline).toBeGreaterThan(0);
      expect(gets.concurrent).toBeGreaterThan(0);
      expect(patches).toEqual([{ expectedRevision: 1, hostnameLabel: "unsaved-draft" }]);
      expect(documentCount).toBe(1);
      expect(unexpectedRequests).toBe(0);
    } finally {
      browser?.kill();
      server?.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);
