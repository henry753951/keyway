import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** A local Chrome, when there is one; browser tests skip without it. */
export const chrome = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  Bun.which("chromium"),
  Bun.which("google-chrome"),
].find((path): path is string => Boolean(path && existsSync(path)));

const dashboard = fileURLToPath(new URL("../", import.meta.url));

/** Absolute import path of a dashboard source file, for a fixture's imports. */
export const source = (path: string) => JSON.stringify(join(dashboard, "src", path));

/**
 * Each stage has its own deadline, so a slow machine is told apart from a failing check. On a fresh
 * CI runner the first headless Chrome launch and the first bundle are slow (once, 10 s or more:
 * the 2026-12-09 "rapid taps" timeout was that, inside a 25 s test budget sized for the check). A
 * test's own timeout is therefore fixtureTimeout(sizes); the check's time is bounded by `page`.
 *
 * Loading the page is its own stage (`load`, until the fixture's code starts): the first page of a
 * cold Chrome is slow too. On 2026-12-09 a runner took 42 s to start Chrome, and the first page then
 * spent the whole 40 s check budget before the fixture ran ("no result"); the check was never late.
 */
export const STAGE_MS = { build: 60_000, chrome: 60_000, load: 60_000, page: 40_000 } as const;
export const fixtureTimeout = (sizes = 1) =>
  STAGE_MS.build + sizes * (STAGE_MS.chrome + STAGE_MS.load + STAGE_MS.page) + 10_000;

async function within<T>(promise: Promise<T>, ms: number, stage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`browser fixture: ${stage} took over ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bundles a TSX fixture with the dashboard's resolution, serves it, and loads it in headless
 * Chrome at each window size. The fixture sets `document.body.dataset.result` to "PASS" or to
 * what failed; returns that value per size.
 */
export async function runFixture(
  code: string,
  sizes: string[],
  expectedNavigations?: string[],
): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "dashboard-fixture-"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    const entry = join(directory, "fixture.tsx");
    // Imports run first, so this marks the fixture's own code starting: the load stage ends there.
    await writeFile(entry, `document.body.dataset.started = "1";\n${code}`);
    // Keep build resolver hooks outside the shared Bun test process.
    const bundler = join(directory, "bundle.ts");
    await writeFile(
      bundler,
      `import { dirname } from "node:path";
const dashboard = ${JSON.stringify(dashboard)};
const bundle = await Bun.build({
  entrypoints: [${JSON.stringify(entry)}],
  target: "browser",
  plugins: [{
    name: "dashboard-resolution",
    setup(build) {
      // Vite's SVG raw imports are strings (e.g. the NAS password ceremony's animated mark).
      build.onResolve({ filter: /[.]svg[?]raw$/ }, ({ path, importer }) => ({
        path: Bun.resolveSync(path.slice(0, -4), dirname(importer)), namespace: "svg-text",
      }));
      build.onLoad({ filter: /.*/, namespace: "svg-text" }, async ({ path }) => ({
        contents: await Bun.file(path).text(), loader: "text",
      }));
      build.onResolve({ filter: /^\\.\\.?\\// }, ({ path, importer }) => ({ path: Bun.resolveSync(path, dirname(importer)) }));
      build.onResolve({ filter: /^@\\// }, ({ path }) => ({ path: Bun.resolveSync(\`./src/\${path.slice(2)}\`, dashboard) }));
      build.onResolve({ filter: /^(react|react-dom|motion|radix-ui|lucide-react|clsx|tailwind-merge|class-variance-authority)(\\/|$)/ }, ({ path }) => ({ path: Bun.resolveSync(path, dashboard) }));
    },
  }],
});
if (!bundle.success) { console.error(bundle.logs); process.exit(1); }
await Bun.write(${JSON.stringify(join(directory, "fixture.js"))}, await bundle.outputs[0].text());
`,
    );
    const timings: string[] = [];
    let started = performance.now();
    const lap = (stage: string) => {
      timings.push(`${stage} ${Math.round(performance.now() - started)} ms`);
      started = performance.now();
    };
    const built = Bun.spawn([process.execPath, bundler], {
      cwd: dashboard,
      stdout: "ignore",
      stderr: "pipe",
    });
    try {
      const errors = await within(new Response(built.stderr).text(), STAGE_MS.build, "build");
      if ((await built.exited) !== 0) throw new Error(`fixture did not build: ${errors}`);
    } finally {
      built.kill();
    }
    lap("build");
    const javascript = await readFile(join(directory, "fixture.js"), "utf8");
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/fixture.js")
          return new Response(javascript, { headers: { "content-type": "text/javascript" } });
        if (path !== "/") return new Response(null, { status: 404 });
        return new Response(
          '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}[hidden]{display:none}</style></head><body><div id="root"></div>' +
            // A module that fails to load or evaluate is reported, not waited for.
            '<script>addEventListener("error", (e) => { document.body.dataset.result ??= "page error: " + e.message; });</script>' +
            '<script type="module" src="/fixture.js"></script></body></html>',
          { headers: { "content-type": "text/html" } },
        );
      },
    });
    const results: string[] = [];
    for (const size of sizes) {
      results.push(
        await readFixturePage(
          server.url.href,
          directory,
          size,
          (stage) => lap(`${stage} ${size}`),
          expectedNavigations,
        ),
      );
      lap(`page ${size}`);
    }
    // Where a slow run spent its time, so CI logs show it (the checks' own time is the page lap).
    if (timings.some((timing) => Number(timing.split(" ").at(-2)) > 5_000))
      console.warn(`browser fixture timings: ${timings.join(", ")}`);
    return results;
  } finally {
    server?.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
}

/** Reads the result from a served fixture, with a fresh Chrome profile for each launch. */
export async function readFixturePage(
  url: string,
  directory: string,
  size?: string,
  timing?: (stage: string) => void,
  expectedNavigations?: string[],
): Promise<string> {
  const profile = await mkdtemp(join(directory, "profile-"));
  const browser = Bun.spawn(
    [
      chrome!,
      "--headless",
      "--no-sandbox",
      "--no-first-run",
      "--disable-extensions",
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      ...(size ? [`--window-size=${size}`] : []),
      "about:blank",
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  try {
    const page = await within(
      devtoolsPage(browser.stderr, expectedNavigations ? "about:blank" : url),
      STAGE_MS.chrome,
      "Chrome start",
    );
    timing?.("Chrome");
    const navigations: string[] = [];
    if (expectedNavigations) {
      page.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data));
        if (message.method === "Page.frameRequestedNavigation")
          navigations.push(message.params.url);
      });
      page.send(JSON.stringify({ id: -1, method: "Page.enable" }));
      page.send(JSON.stringify({ id: -2, method: "Page.navigate", params: { url } }));
    }
    const result = await resultOf(page, () => timing?.("load"));
    if (
      result === "PASS" &&
      expectedNavigations &&
      JSON.stringify(navigations) !== JSON.stringify(expectedNavigations)
    )
      return `unexpected navigation requests: ${JSON.stringify(navigations)}`;
    return result;
  } finally {
    browser.kill();
    await browser.exited;
    await rm(profile, { recursive: true, force: true });
  }
}

/** Opens the page through the DevTools endpoint Chrome prints. */
async function devtoolsPage(stderr: ReadableStream<Uint8Array>, url: string): Promise<WebSocket> {
  const reader = stderr.getReader();
  let printed = "";
  let port: string | undefined;
  while (!port) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`Chrome did not start: ${printed}`);
    printed += new TextDecoder().decode(chunk.value);
    port = printed.match(/ws:\/\/[^:]+:(\d+)\//)?.[1];
  }
  reader.releaseLock();
  const page = (await (
    await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(url)}`, { method: "PUT" })
  ).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  return socket;
}

/**
 * Waits (at most STAGE_MS.load) for the fixture's code to start, calls `loaded`, then waits (at
 * most STAGE_MS.page) for its result.
 */
async function resultOf(socket: WebSocket, loaded: () => void): Promise<string> {
  let id = 0;
  const evaluate = (expression: string) =>
    new Promise<unknown>((resolve) => {
      const call = ++id;
      const listen = (event: MessageEvent) => {
        const message = JSON.parse(String(event.data)) as {
          id?: number;
          result?: { result?: { value?: unknown } };
        };
        if (message.id !== call) return;
        socket.removeEventListener("message", listen);
        resolve(message.result?.result?.value);
      };
      socket.addEventListener("message", listen);
      socket.send(
        JSON.stringify({
          id: call,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        }),
      );
    });
  const poll = async (expression: string, ms: number, stage: string) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const value = await within(evaluate(expression), Math.max(1, deadline - Date.now()), stage);
      if (typeof value === "string") return value;
      await Bun.sleep(50);
    }
    return null;
  };
  try {
    const started = await poll(
      "document.body?.dataset.result ?? document.body?.dataset.started ?? null",
      STAGE_MS.load,
      "page load",
    );
    if (started === null) return `page did not load within ${STAGE_MS.load} ms`;
    loaded();
    return (
      (await poll("document.body?.dataset.result ?? null", STAGE_MS.page, "page result")) ??
      "no result"
    );
  } finally {
    socket.close();
  }
}
