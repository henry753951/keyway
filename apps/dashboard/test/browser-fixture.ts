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
 * Bundles a TSX fixture with the dashboard's resolution, serves it, and loads it in headless
 * Chrome at each window size. The fixture sets `document.body.dataset.result` to "PASS" or to
 * what failed; returns that value per size.
 */
export async function runFixture(code: string, sizes: string[]): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "dashboard-fixture-"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  let browser: ReturnType<typeof Bun.spawn> | undefined;
  try {
    const entry = join(directory, "fixture.tsx");
    await writeFile(entry, code);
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
    const built = Bun.spawn([process.execPath, bundler], {
      cwd: dashboard,
      stdout: "ignore",
      stderr: "pipe",
    });
    const errors = await new Response(built.stderr).text();
    if ((await built.exited) !== 0) throw new Error(`fixture did not build: ${errors}`);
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
          '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}[hidden]{display:none}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
          { headers: { "content-type": "text/html" } },
        );
      },
    });
    const results: string[] = [];
    for (const size of sizes) {
      // Real time (not --virtual-time-budget): animations run as on a device.
      browser = Bun.spawn(
        [
          chrome!,
          "--headless",
          "--no-sandbox",
          "--no-first-run",
          "--disable-extensions",
          `--user-data-dir=${join(directory, "profile")}`,
          "--remote-debugging-port=0",
          `--window-size=${size}`,
          "about:blank",
        ],
        { stdout: "ignore", stderr: "pipe" },
      );
      results.push(await resultOf(browser.stderr as ReadableStream<Uint8Array>, server.url.href));
      browser.kill();
      await browser.exited;
    }
    return results;
  } finally {
    browser?.kill();
    server?.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
}

/** Opens the page through the DevTools endpoint Chrome prints, and waits for its result. */
async function resultOf(stderr: ReadableStream<Uint8Array>, url: string): Promise<string> {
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
  try {
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      const result = await evaluate("document.body?.dataset.result ?? null");
      if (typeof result === "string") return result;
      await Bun.sleep(50);
    }
    return "no result";
  } finally {
    socket.close();
  }
}
