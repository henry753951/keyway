import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { isRecentSignIn, sessionCookieName } from "../src/lib/security.ts";
import type { OAuthProvider } from "../src/features/auth/oauth.ts";
import { notificationFakes } from "./notification-fakes.ts";

test("self-service credential changes reject stale sessions before credential writes", async () => {
  const now = Date.now();
  assert.equal(isRecentSignIn(new Date(now - 300_000), now), true);
  assert.equal(isRecentSignIn(new Date(now - 300_001), now), false);
  assert.equal(isRecentSignIn(new Date(NaN), now), false);
  const userId = randomUUID();
  const credentialId = randomUUID();
  const sessionId = randomUUID();
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
  let verifiedAt = new Date(now - 600_000);
  let writes = 0;
  const models = {
    ...notificationFakes().models,
    async $queryRaw() {
      return [{ status: "ACTIVE", activatedAt: new Date() }];
    },
    session: {
      async findUnique() {
        return {
          id: sessionId,
          authMethod: "INVITE",
          verifiedAt,
          expiresAt: new Date(now + 86_400_000),
          revokedAt: null,
          user: { id: userId, status: "ACTIVE", roles: [] },
        };
      },
    },
    oAuthState: {
      async findUnique() {
        return { id: randomUUID(), purpose: "LINK", userId, sessionId };
      },
      async updateMany() {
        return { count: 1 };
      },
    },
    externalIdentity: {
      async findUnique() {
        return { id: randomUUID(), providerUserId: "linked-test-account" };
      },
      // Another sign-in method remains, so removing this one is allowed.
      async count() {
        return 1;
      },
      async delete() {
        writes++;
      },
    },
    passkeyCredential: {
      async findFirst() {
        return { id: credentialId };
      },
      async count() {
        return 1;
      },
      async delete() {
        writes++;
        return { count: 1 };
      },
    },
    nasPasswordVault: {
      async deleteMany() {
        return { count: 0 };
      },
    },
    auditEvent: {
      async create() {
        writes++;
      },
    },
  };
  const db = {
    ...models,
    async $transaction(callback: (tx: typeof models) => Promise<unknown>) {
      return callback(models);
    },
  } as unknown as Db;
  const github: OAuthProvider = {
    key: "github",
    async authorizationUrl() {
      throw new Error("Stale sessions must not reach the provider");
    },
    async profileFromCallback() {
      return { id: "proved-provider-account", username: "proved-owner" };
    },
  };
  const app = createApp({
    config,
    db,
    oauthProviders: new Map([["github", github]]),
  });
  const request = (path: string, body?: object, signedIn = true) =>
    app.request(`/api/v1${path}`, {
      method: "POST",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        ...(signedIn ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test-session` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const mutations: Array<[string, object?]> = [
    [`/me/passkeys/${credentialId}/revoke`],
    ["/me/identities/github/unlink"],
    ["/me/identities/discord/unlink"],
    ["/me/passkeys/options"],
    [
      "/me/passkeys/verify",
      {
        challengeId: randomUUID(),
        credential: {
          id: "test-credential",
          rawId: "test-credential",
          type: "public-key",
          response: { clientDataJSON: "test-data", attestationObject: "test-attestation" },
          clientExtensionResults: {},
        },
      },
    ],
    ["/me/mfa/totp/setup"],
    ["/me/mfa/totp/confirm", { code: "123456" }],
    ["/me/mfa/totp/disable"],
    ["/me/mfa/recovery-codes"],
    ["/auth/oauth/github/start", { purpose: "link" }],
  ];
  for (const [path, body] of mutations) {
    const guest = await request(path, body, false);
    assert.equal(guest.status, 401, path);
    const stale = await request(path, body);
    assert.equal(stale.status, 403, path);
    assert.deepEqual(await stale.json(), { error: "recent_login_required" });
    assert.equal(stale.headers.get("cache-control"), "private, no-store");
  }
  const callback = await app.request("/api/v1/auth/oauth/github/callback?code=x&state=test-state", {
    headers: {
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test-session; keyway_oauth=test-state`,
    },
  });
  assert.equal(callback.status, 302);
  assert.equal(
    new URL(callback.headers.get("location")!).searchParams.get("oauth_error"),
    "session",
  );
  assert.equal(writes, 0);
  verifiedAt = new Date();
  for (const [path] of mutations.slice(0, 3)) assert.equal((await request(path)).status, 200);
  assert.equal(writes, 6, "recent email sessions still perform the deletion and its audit");
});
