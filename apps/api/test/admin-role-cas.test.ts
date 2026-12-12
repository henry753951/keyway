import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { updateUserSchema } from "../src/http/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import { notificationFakes } from "./notification-fakes.ts";

function fixture(initialRoles = ["member", "admin"]) {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  });
  const actorId = randomUUID();
  const target = {
    id: randomUUID(),
    username: "target",
    email: "target@example.test",
    displayName: "Target",
    status: "ACTIVE",
    activatedAt: new Date(),
    emailVerifiedAt: null,
    nasTier: null,
    roles: initialRoles.map((key) => ({ role: { key } })),
  };
  const effects: string[] = [];
  const models = {
    ...notificationFakes().models,
    session: {
      async findUnique() {
        return {
          id: randomUUID(),
          authMethod: "INVITE",
          verifiedAt: new Date(),
          strongVerified: true,
          recoveryOnly: false,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60000),
          user: {
            ...target,
            id: actorId,
            mfaRecoveryRequired: false,
            roles: [{ role: { key: "admin" } }],
          },
        };
      },
      async updateMany() {
        effects.push("revoke");
        return { count: 1 };
      },
    },
    user: {
      async findUnique() {
        return structuredClone(target);
      },
      // Another active administrator exists, so removing this one's admin role is allowed.
      async count() {
        return 2;
      },
      async update({
        data,
      }: {
        data: { roles: { create: Array<{ role: { connect: { key: string } } }> } };
      }) {
        effects.push("update");
        target.roles = data.roles.create.map(({ role }) => ({ role: { key: role.connect.key } }));
        return structuredClone(target);
      },
    },
    auditEvent: {
      async create() {
        effects.push("audit");
      },
    },
  };
  const db = {
    ...models,
    async $transaction(
      callback: (tx: typeof models) => Promise<unknown>,
      options: { isolationLevel: string },
    ) {
      assert.equal(options.isolationLevel, "Serializable");
      return callback(models);
    },
  } as unknown as Db;
  const app = createApp({
    db,
    config,
    oauthProviders: new Map(),
  });
  return {
    target,
    effects,
    request: (body: object) =>
      app.request(`/api/v1/admin/users/${target.id}`, {
        method: "PATCH",
        headers: {
          origin: config.PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=mock-session`,
        },
        body: JSON.stringify(body),
      }),
  };
}

test("role updates require unique expectedRoles; status-only and NAS payloads retain their shape", () => {
  assert.equal(updateUserSchema.safeParse({ roles: ["member"] }).success, false);
  assert.equal(
    updateUserSchema.safeParse({ roles: ["member"], expectedRoles: null }).success,
    false,
  );
  assert.equal(
    updateUserSchema.safeParse({ roles: ["member"], expectedRoles: ["member", "member"] }).success,
    false,
  );
  assert.equal(updateUserSchema.safeParse({ roles: ["member"], expectedRoles: [] }).success, true);
  assert.equal(updateUserSchema.safeParse({ status: "DISABLED" }).success, true);
  assert.equal(
    updateUserSchema.safeParse({ nasTier: null, expectedNasTier: "ADMIN" }).success,
    true,
  );
});

test("missing expectedRoles cannot bypass the real role update endpoint", async () => {
  const f = fixture();
  const response = await f.request({ roles: ["member"] });
  assert.equal(response.status, 400);
  assert.deepEqual(f.effects, []);
});

test("sorted exact comparison accepts reordered roles and revokes sessions only on success", async () => {
  const f = fixture();
  const response = await f.request({
    roles: ["member"],
    expectedRoles: ["admin", "member"],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(f.target.roles, [{ role: { key: "member" } }]);
  assert.deepEqual(f.effects, ["update", "revoke", "audit"]);
});

test("stale roles cannot restore a revoked grant and conflict has no write/revocation/audit effects", async () => {
  const f = fixture();
  assert.equal(
    (await f.request({ roles: ["member"], expectedRoles: ["member", "admin"] })).status,
    200,
  );
  f.effects.length = 0;
  const response = await f.request({
    roles: ["member", "admin"],
    expectedRoles: ["member", "admin"],
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "concurrent_change" });
  assert.deepEqual(f.target.roles, [{ role: { key: "member" } }]);
  assert.deepEqual(f.effects, []);
});

test("expectedRoles compares the whole current set, including unrecognized keys and empty legacy sets", async () => {
  const f = fixture(["member", "custom-role"]);
  assert.equal((await f.request({ roles: ["member"], expectedRoles: ["member"] })).status, 409);
  assert.equal(
    (await f.request({ roles: ["member"], expectedRoles: ["custom-role", "member"] })).status,
    200,
  );
  const empty = fixture([]);
  assert.equal((await empty.request({ roles: ["member"], expectedRoles: [] })).status, 200);
});
