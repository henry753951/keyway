import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

/** Where the page lives; the spec it renders is the one `app.doc31` serves. */
export const API_DOCS_PATH = "/api/docs";
const SPEC_PATH = "/api/openapi.json";

/**
 * Scalar's single-file browser build, served from this process so the page loads nothing from
 * another origin. Its path carries the version, so it can be cached for good.
 */
function scalarBundle() {
  const dist = dirname(fileURLToPath(import.meta.resolve("@scalar/api-reference")));
  const { version } = JSON.parse(readFileSync(join(dist, "..", "package.json"), "utf8")) as {
    version: string;
  };
  return { version, file: join(dist, "browser", "standalone.js") };
}

/**
 * The page may run only its own two scripts and connect only to this origin. Scalar adds its
 * styles at runtime, which needs `'unsafe-inline'` for styles (not scripts).
 */
export const API_DOCS_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * Read-only reference: no request client or "test request" (calls would carry the visitor's
 * cookies), no Scalar agent, MCP, telemetry or developer tools. Colours follow the Keyway
 * palette (moss, paper, lime).
 */
const INIT_SCRIPT = `"use strict";
(function () {
  var el = document.getElementById("api-docs");
  window.Scalar.createApiReference(el, {
    url: el.dataset.url,
    localization: { locale: "zh-TW" },
    hideClientButton: true,
    hideTestRequestButton: true,
    showDeveloperTools: "never",
    telemetry: false,
    agent: { disabled: true },
    mcp: { disabled: true },
    documentDownloadType: "json",
    customCss: ${JSON.stringify(`
.light-mode {
  --scalar-background-1: #f6f5f0;
  --scalar-background-2: #eeede6;
  --scalar-background-3: #e4e3da;
  --scalar-color-1: #16241c;
  --scalar-color-2: #3e4b43;
  --scalar-color-3: #6b766f;
  --scalar-color-accent: #213c2e;
  --scalar-background-accent: #cdf04f33;
  --scalar-border-color: #d9d8cf;
}
.dark-mode {
  --scalar-background-1: #111c16;
  --scalar-background-2: #18261e;
  --scalar-background-3: #213c2e;
  --scalar-color-1: #f6f5f0;
  --scalar-color-2: #c9cdc6;
  --scalar-color-3: #949c95;
  --scalar-color-accent: #cdf04f;
  --scalar-background-accent: #cdf04f1f;
  --scalar-border-color: #2a3a31;
}
.light-mode .t-doc__sidebar, .dark-mode .t-doc__sidebar {
  --scalar-sidebar-background-1: var(--scalar-background-1);
  --scalar-sidebar-color-active: var(--scalar-color-accent);
  --scalar-sidebar-item-active-background: var(--scalar-background-accent);
}`)},
  });
})();
`;

function asset(c: Context, body: Uint8Array, gzipped: Uint8Array, type: string, cache: string) {
  const gzip = /\bgzip\b/.test(c.req.header("accept-encoding") ?? "");
  c.header("Content-Type", type);
  c.header("Cache-Control", cache);
  c.header("Vary", "Accept-Encoding");
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  if (gzip) c.header("Content-Encoding", "gzip");
  return c.body(new Uint8Array(gzip ? gzipped : body));
}

function page(scriptPath: string) {
  return `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>Keyway API 文件</title>
</head>
<body>
<noscript>此頁需要 JavaScript。原始規格：<a href="${SPEC_PATH}">${SPEC_PATH}</a></noscript>
<div id="api-docs" data-url="${SPEC_PATH}"></div>
<script src="${scriptPath}"></script>
<script src="${API_DOCS_PATH}/init.js"></script>
</body>
</html>
`;
}

/**
 * `/api/docs`: the public OpenAPI document rendered by a self-hosted Scalar. It shows exactly
 * what `/api/openapi.json` already publishes; every endpoint keeps its own authorization.
 */
export function registerApiDocsRoutes(app: OpenAPIHono): void {
  const { version, file } = scalarBundle();
  const scriptPath = `${API_DOCS_PATH}/scalar-${version}.js`;
  const html = page(scriptPath);
  const init = new TextEncoder().encode(INIT_SCRIPT);
  const initGzip = gzipSync(init);
  // Read and compressed on first use, so start-up does not pay for a page few people open.
  let bundle: { body: Buffer; gzipped: Buffer } | null = null;

  app.get(API_DOCS_PATH, (c) => {
    c.header("Content-Security-Policy", API_DOCS_CSP);
    c.header("Cache-Control", "no-cache");
    return c.html(html);
  });
  app.get(`${API_DOCS_PATH}/`, (c) => c.redirect(API_DOCS_PATH, 301));
  app.get(`${API_DOCS_PATH}/init.js`, (c) =>
    asset(c, init, initGzip, "text/javascript; charset=utf-8", "no-cache"),
  );
  app.get(scriptPath, (c) => {
    if (!bundle) {
      const body = readFileSync(file);
      bundle = { body, gzipped: gzipSync(body) };
    }
    return asset(
      c,
      bundle.body,
      bundle.gzipped,
      "text/javascript; charset=utf-8",
      "public, max-age=31536000, immutable",
    );
  });
}
