import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";

test("SAML writes and creation take the shared username lock before app-specific operations", async () => {
  const id = randomUUID();
  const actorId = randomUUID();
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
    OIDC_STORAGE_KEY: Buffer.alloc(32, 1).toString("base64"),
    SAML_ISSUER: "http://localhost:5175",
  });
  const record = {
    id,
    slug: "test-sp",
    type: "SAML",
    oidcClientId: null,
    ownerId: null,
    sso: {
      applicationId: id,
      version: 1,
      revokedAt: null as Date | null,
      secretCiphertext: null,
      signingCertPem: null,
      entityId: null,
      settings: { type: "SAML", nameId: "username", spMetadata: "x".repeat(100), encrypted: false },
    },
  };
  const order: string[] = [];
  const models = {
    async $queryRaw(sql: TemplateStringsArray, ...values: unknown[]) {
      if (sql.join("").includes("'saml-username-nameid'")) order.push("identity");
      else if (values[0] === `application-sso:${id}`) order.push("app");
      return [];
    },
    session: {
      async findUnique() {
        return {
          id: randomUUID(),
          authMethod: "INVITE",
          verifiedAt: new Date(),
          recoveryOnly: false,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400_000),
          user: {
            id: actorId,
            status: "ACTIVE",
            mfaRecoveryRequired: false,
            roles: [{ role: { key: "admin" } }],
          },
        };
      },
    },
    application: {
      async create() {
        assert.deepEqual(order, ["identity"], "creation must take the shared lock first");
        order.push("create");
        throw new Error("Stop the fixture before SAML key generation");
      },
      async findUnique() {
        return record;
      },
      async findFirst() {
        return record;
      },
      async findUniqueOrThrow() {
        return record;
      },
      async update() {},
    },
    applicationSso: {
      async findUnique() {
        assert.deepEqual(order, ["identity", "app"]);
        return record.sso;
      },
      async upsert() {
        assert.deepEqual(order, ["identity", "app"]);
        order.push("write");
        record.sso.revokedAt = new Date();
        record.sso.version++;
      },
    },
    samlRequest: { async deleteMany() {} },
    auditEvent: {
      async count() {
        return 0;
      },
      async create() {},
    },
  };
  const db = {
    ...models,
    async $transaction(callback: (tx: typeof models) => Promise<unknown>) {
      return callback(models);
    },
  } as unknown as Db;
  const app = createApp({
    config,
    db,
    oauthProviders: new Map(),
  });
  const response = await app.request(`/api/v1/admin/apps/${id}/sso/revoke`, {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      "content-type": "application/json",
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test-session`,
    },
    body: JSON.stringify({ version: 1 }),
  });
  assert.equal(response.status, 200, await response.text());
  assert.deepEqual(order, ["identity", "app", "write"]);

  order.length = 0;
  const creation = await app.request("/api/v1/admin/apps", {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      "content-type": "application/json",
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test-session`,
    },
    body: JSON.stringify({
      slug: "new-saml-sp",
      name: "New SAML SP",
      category: "Test",
      type: "SAML",
      url: "https://sp.example.test",
      roles: ["member"],
      protocolSettings: record.sso.settings,
    }),
  });
  assert.equal(creation.status, 500, "the fixture intentionally stops inside application.create");
  assert.deepEqual(order, ["identity", "create"], "no SAML preparation should follow create");
});
