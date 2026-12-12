import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

test("slow-request reports keep only templates and timings, capped per person", async () => {
  const actorId = randomUUID();
  const stored: Array<Record<string, unknown>> = [];
  let signedIn = false;
  const rateLimits = fakeRateLimitBuckets();
  const models = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      return rateLimits(strings, ...values) ?? [];
    },
    session: {
      async findUnique() {
        if (!signedIn) return null;
        return {
          id: randomUUID(),
          expiresAt: new Date(Date.now() + 600_000),
          revokedAt: null,
          authMethod: "EMAIL",
          factor: "PASSKEY",
          verifiedAt: new Date(),
          user: { id: actorId, status: "ACTIVE", roles: [] },
        };
      },
    },
    auditEvent: {
      async create({ data }: { data: Record<string, unknown> }) {
        stored.push(data);
      },
    },
  };
  const db = {
    ...models,
    async $transaction(fn: (tx: typeof models) => Promise<unknown>) {
      return fn(models);
    },
  } as unknown as Db;
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  });
  const app = createApp({ db, config });
  const detail = {
    kind: "api",
    method: "GET",
    path: "/api/v1/admin/users/:id/email",
    status: null,
    pending: true,
    durationMs: 10_000,
    timing: null,
    serviceWorker: true,
    visibility: "visible",
    online: true,
    inflight: 4,
    page: "/admin/users",
  };
  const request = (body: unknown, origin = config.PUBLIC_ORIGIN) =>
    app.request("/api/v1/me/client-diagnostics", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test`,
        "user-agent": "Test browser",
      },
      body: JSON.stringify(body),
    });
  assert.equal((await request(detail)).status, 401);
  signedIn = true;
  assert.equal((await request(detail, "https://another.example")).status, 403);
  assert.equal((await request({ ...detail, page: "/admin/users/alice" })).status, 400);
  for (const path of [
    "/api/v1/admin/users/:id/email?token=raw",
    "/api/v1/admin/users/alice/email",
    "/api/v1/users/someone@example.org",
    "https://evil.example/x",
  ])
    assert.equal((await request({ ...detail, path })).status, 400);
  assert.equal((await request({ ...detail, url: "/raw" })).status, 400);
  assert.equal((await request(detail)).status, 200);
  assert.deepEqual(stored[0]?.detail, detail);
  assert.equal(stored[0]?.action, "dashboard.slow_request");
  assert.equal(stored[0]?.targetId, "/api/v1/admin/users/:id/email");
  assert.equal(stored[0]?.outcome, "pending");
  assert.equal((await request({ ...detail, status: 200, pending: false })).status, 200);
  assert.equal(stored[1]?.outcome, "slow");
  assert.equal((await request({ ...detail, pending: false })).status, 200);
  assert.equal(stored[2]?.outcome, "failed");
  for (let index = 3; index < 20; index++) assert.equal((await request(detail)).status, 200);
  assert.equal((await request(detail)).status, 429);
});
