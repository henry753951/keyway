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
const db = createDb(config.DATABASE_URL);
const app = createApp({
  db,
  config,
});

test("health and generated API spec work without a database connection", async () => {
  const health = await app.request("/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  const spec = await app.request("/api/openapi.json");
  assert.equal(spec.status, 200);
  const document: unknown = await spec.json();
  assert.equal(typeof document, "object");
  // The public document: account operations yes, sign-in internals no (see api-policy.test).
  assert.match(JSON.stringify(document), /\/api\/v1\/me"/);
  assert.doesNotMatch(JSON.stringify(document), /\/api\/v1\/auth\/passkey\/verify/);
});

test("cross-origin API mutations are rejected before touching persistence", async () => {
  const response = await app.request("/api/v1/auth/email/start", {
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: JSON.stringify({ identity: "member" }),
  });
  assert.equal(response.status, 403);
  const missingOrigin = await app.request("/api/v1/auth/email/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identity: "member" }),
  });
  assert.equal(missingOrigin.status, 403);
});

test("private API responses explicitly prohibit caching", async () => {
  const response = await app.request("/api/v1/me");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
