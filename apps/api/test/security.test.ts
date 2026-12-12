import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import {
  codeDigest,
  equalHex,
  hasAdminRole,
  isActiveSession,
  isSafeReturnPath,
  normalizedIdentity,
  randomCode,
  removesActiveAdmin,
  sessionDigest,
  sessionToken,
} from "../src/lib/security.ts";

test("email code digest is challenge-bound and uses constant-time comparison", () => {
  const key = "01234567890123456789012345678901";
  const digest = codeDigest(key, "challenge-a", "12345678");
  assert.equal(equalHex(digest, codeDigest(key, "challenge-a", "12345678")), true);
  assert.equal(equalHex(digest, codeDigest(key, "challenge-b", "12345678")), false);
  assert.equal(equalHex(digest, "broken"), false);
  assert.match(randomCode(), /^\d{8}$/);
});

test("sessions use unique opaque tokens and store only digests", () => {
  const first = sessionToken();
  const second = sessionToken();
  assert.notEqual(first, second);
  assert.notEqual(first, sessionDigest(first));
  assert.equal(sessionDigest(first).length, 64);
});

test("recovery access is explicit and cannot bypass expiry, revocation or disabled accounts", () => {
  const session = {
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    recoveryOnly: false,
    user: { status: "ACTIVE", mfaRecoveryRequired: false },
  };
  assert.equal(isActiveSession(session), true);
  for (const restricted of [
    { ...session, recoveryOnly: true },
    { ...session, user: { ...session.user, mfaRecoveryRequired: true } },
  ]) {
    assert.equal(isActiveSession(restricted), false);
    assert.equal(isActiveSession(restricted, true), true);
  }
  for (const invalid of [
    null,
    { ...session, revokedAt: new Date() },
    { ...session, expiresAt: new Date(0) },
    { ...session, user: { ...session.user, status: "DISABLED" } },
  ])
    assert.equal(isActiveSession(invalid, true), false);
});

test("admin authorization depends on an active session's role, not its login method", () => {
  assert.equal(hasAdminRole(null), false);
  assert.equal(hasAdminRole({ roles: ["member"] }), false);
  assert.equal(hasAdminRole({ roles: ["website:admin"] }), false);
  assert.equal(hasAdminRole({ roles: ["admin"] }), true);
});

test("identities normalize and return paths reject external targets", () => {
  assert.equal(normalizedIdentity("  Member@Example.org  "), "member@example.org");
  assert.equal(isSafeReturnPath("/apps/foo"), true);
  for (const candidate of [
    "https://evil.example",
    "//evil.example",
    "/\\evil",
    "/\nLocation: evil",
  ]) {
    assert.equal(isSafeReturnPath(candidate), false);
  }
});

test("identity issuer cannot silently lose a host-only dashboard session", () => {
  const base = {
    DATABASE_URL: "postgresql://localhost:5432/keyway_test",
    PUBLIC_ORIGIN: "https://login.example.com",
    OTP_SECRET: "01234567890123456789012345678901",
  };
  const oidc = {
    OIDC_STORAGE_KEY: Buffer.alloc(32, 1).toString("base64"),
    OIDC_COOKIE_KEYS: JSON.stringify(["a".repeat(32), "b".repeat(32)]),
    OIDC_JWKS_JSON: JSON.stringify({ keys: [{ kty: "EC", kid: "k", d: "x" }] }),
  };
  assert.equal(
    readConfig({ ...base, ...oidc, OIDC_ISSUER: "https://login.example.com" }).PUBLIC_ORIGIN,
    base.PUBLIC_ORIGIN,
  );
  assert.throws(
    () => readConfig({ ...base, ...oidc, OIDC_ISSUER: "https://other.example.com" }),
    /same host/,
  );
  assert.throws(
    () => readConfig({ ...base, ...oidc, SAML_ISSUER: "https://other.example.com" }),
    /same host/,
  );
  assert.throws(
    () => readConfig({ ...base, PUBLIC_ORIGIN: "http://login.example.com" }),
    /requires HTTPS/,
  );
});

test("active admin cannot be removed without another active admin", () => {
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], "DISABLED", undefined), true);
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], undefined, ["member"]), true);
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], undefined, ["admin", "member"]), false);
  assert.equal(removesActiveAdmin("PENDING", ["admin"], "DISABLED", undefined), false);
  assert.equal(removesActiveAdmin("ACTIVE", ["member"], "DISABLED", undefined), false);
});
