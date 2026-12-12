import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { uniform429 } from "../src/http/api-guard.ts";
import { apiDocument } from "../src/http/openapi-doc.ts";
import { describeLimit, LIMITS, POLICIES, policyFor, TAGS } from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/keyway_test",
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
  OTP_SECRET: "01234567890123456789012345678901",
});
const app = createApp({ db: createDb(config.DATABASE_URL), config, mailer: null });
const METHODS = ["get", "post", "put", "patch", "delete"];
type Doc = {
  paths: Record<
    string,
    Record<string, { tags?: string[]; security?: unknown[]; responses?: Record<string, unknown> }>
  >;
  tags: { name: string }[];
  components: { schemas?: Record<string, unknown> };
};
const operations = (doc: Doc) =>
  Object.entries(doc.paths).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method]).map((method) => ({
      key: `${method.toUpperCase()} ${path}`,
      operation: item[method]!,
    })),
  );

test("every operation has a policy, and every policy an operation", () => {
  const full = apiDocument(app, "http://127.0.0.1:3000", false) as unknown as Doc;
  const keys = new Set(operations(full).map(({ key }) => key));
  const missing = [...keys].filter((key) => !POLICIES[key]);
  assert.deepEqual(missing, [], "add these to lib/api-policy.ts");
  const stale = Object.keys(POLICIES).filter((key) => !keys.has(key));
  assert.deepEqual(stale, [], "these policies name no operation");
});

test("the public document hides internal operations and lists categories in order", () => {
  const doc = apiDocument(app, "http://127.0.0.1:3000", true) as unknown as Doc;
  const keys = operations(doc).map(({ key }) => key);
  for (const hidden of [
    "POST /api/v1/auth/passkey/verify",
    "POST /api/v1/gateway-agent/report",
    "POST /api/v1/notifications/act",
    "GET /api/v1/invite/{token}",
  ])
    assert.ok(!keys.includes(hidden), hidden);
  assert.ok(keys.includes("GET /api/v1/me"));
  const order = TAGS.map((tag) => tag.name as string);
  const listed = doc.tags.map((tag) => tag.name);
  assert.ok(!listed.includes("內部"));
  assert.deepEqual(
    listed,
    order.filter((name) => listed.includes(name)),
    "tags follow the policy order",
  );
  for (const { key, operation } of operations(doc)) {
    assert.equal(operation.tags?.length, 1, key);
    if (POLICIES[key]?.limits?.length)
      assert.ok(operation.responses?.["429"], `${key} documents 429`);
    assert.ok(operation.security?.length, `${key} says how to call it`);
  }
  // Schemas only internal operations use are gone.
  assert.ok(!JSON.stringify(doc).includes("PasskeyLoginVerify"));
});

test("the served document is the public one", async () => {
  const response = await app.request("/api/openapi.json");
  assert.equal(response.status, 200);
  const doc = (await response.json()) as Doc;
  assert.ok(!doc.paths["/api/v1/auth/passkey/verify"]);
  assert.ok(doc.paths["/api/v1/me"]);
});

test("API tokens never reach sign-in methods, secrets, tokens or administration", () => {
  const sensitive =
    /\/(?:auth|reauth|invite|passkeys|mfa|email|identities|username|sessions\/|nas|access-tokens|api-tokens|service-tokens|sso|push-subscriptions|notification-preferences)(?:\/|$)|\/admin\/(?:users|audit|security|sync|status|nas)/;
  for (const [key, policy] of Object.entries(POLICIES)) {
    if (!policy.callers.includes("api_token")) continue;
    assert.ok(policy.scope, `${key} accepts tokens without a scope`);
    assert.ok(!sensitive.test(key), `${key} must not accept API tokens`);
  }
});

test("policy lookup prefers literal paths and reads parameters", () => {
  assert.equal(
    policyFor("GET", "/api/v1/admin/app-routes/sync")?.key,
    "GET /api/v1/admin/app-routes/sync",
  );
  const history = policyFor("GET", "/api/v1/admin/app-routes/abc/history");
  assert.equal(history?.key, "GET /api/v1/admin/app-routes/{id}/history");
  assert.deepEqual(history?.params, { id: "abc" });
  assert.equal(policyFor("HEAD", "/api/v1/me")?.key, "GET /api/v1/me");
  assert.equal(policyFor("GET", "/api/v1/nope"), null);
});

test("limits read as Chinese sentences", () => {
  assert.equal(describeLimit(LIMITS.memberInvite), "每小時 20 次（每人）");
  assert.equal(describeLimit(LIMITS.announcementPerDay), "每天 30 次（每人）");
  assert.equal(describeLimit(LIMITS.emailStart), "每 10 分鐘 30 次（每個來源 IP）");
});

test("every 429 gets Retry-After and retryAfter, keeping the feature's code", async () => {
  const plain = await uniform429(
    new Response(JSON.stringify({ error: "mail_unavailable" }), { status: 429 }),
  );
  assert.equal(plain.headers.get("retry-after"), "60");
  assert.deepEqual(await plain.json(), { error: "mail_unavailable", retryAfter: 60 });
  const timed = await uniform429(
    new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "Retry-After": "5" },
    }),
  );
  assert.deepEqual(await timed.json(), { error: "rate_limited", retryAfter: 5 });
});

test("API tokens are refused where no scope is listed, before any lookup", async () => {
  // No database here: a token on an operation that never takes tokens must still fail closed.
  const response = await app.request("/api/v1/me/passkeys", {
    headers: { authorization: "Bearer kwp_x" },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "api_token_not_allowed" });
});

test("only operations that send mail or notifications are limited by the guard", () => {
  for (const [key, policy] of Object.entries(POLICIES))
    for (const name of policy.limits ?? [])
      if (LIMITS[name].enforce === "policy")
        assert.ok(LIMITS[name].sends, `${key}: ${name} is not a sending limit`);
});

test("route service tokens and other bearer values are not API tokens", async () => {
  // A route token (kwy_) never authenticates as a person on the API.
  const response = await app.request("/api/v1/me", {
    headers: { authorization: "Bearer kwy_x" },
  });
  assert.equal(response.status, 401);
});
