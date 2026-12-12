import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
  OTP_SECRET: "01234567890123456789012345678901",
});
const app = createApp({
  db: createDb(config.DATABASE_URL),
  config,
});

test("the API docs page loads only same-origin scripts under a strict CSP", async () => {
  const response = await app.request("/api/docs");
  assert.equal(response.status, 200);
  const csp = response.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  const html = await response.text();
  assert.match(html, /<title>Keyway API 文件<\/title>/);
  assert.match(html, /data-url="\/api\/openapi\.json"/);
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 2);
  // No inline scripts and nothing from another origin.
  assert.equal(html.match(/<script/g)?.length, 2);
  for (const src of scripts) assert.match(src ?? "", /^\/api\/docs\//);

  const bundle = await app.request(scripts[0] ?? "", { headers: { "accept-encoding": "gzip" } });
  assert.equal(bundle.status, 200);
  assert.equal(bundle.headers.get("content-encoding"), "gzip");
  assert.match(bundle.headers.get("cache-control") ?? "", /immutable/);

  const init = await app.request("/api/docs/init.js");
  const code = await init.text();
  assert.match(code, /hideTestRequestButton: true/);
  assert.match(code, /telemetry: false/);
});
