import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { createUserSchema } from "../src/http/contracts.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import {
  acceptablePassword,
  assertOwnership,
  nasGroups,
  nasMarker,
  nasTierGroups,
  nasUsername,
} from "../src/features/nas/accounts.ts";
import { nasPasswordSchema } from "../src/features/nas/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { NasAccount } from "../src/generated/prisma/client.ts";
import { notificationFakes } from "./notification-fakes.ts";

test("NAS ownership, environment isolation and password policy fail closed", () => {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "0".repeat(32),
  });
  const userId = randomUUID();
  const username = nasUsername(config, userId, "some.user");
  const account: NasAccount = {
    userId,
    username,
    nasUid: 1033,
    linkedFingerprint: null,
    tier: "MEMBER",
    status: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    errorCode: null,
    appliedEmail: null,
    attemptedKey: null,
    attempts: 0,
    nextAttemptAt: null,
    verifiedAt: null,
    leaseToken: null,
    leaseUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const remote = { name: username, uid: 1033, description: nasMarker(config, userId) };
  assert.doesNotThrow(() => assertOwnership(config, account, remote));
  for (const changed of [
    { ...remote, uid: 1034 },
    { ...remote, name: "student" },
    { ...remote, description: "Original NAS user" },
  ])
    assert.throws(() => assertOwnership(config, account, changed));
  assert.notEqual(
    username,
    nasUsername({ ...config, PUBLIC_ORIGIN: "https://keyway.example.com" }, userId, "some.user"),
  );
  assert.ok(username.length <= 31 && /^kw_[a-z0-9_]+$/.test(username));
  const strong = { score: 4, entropy: 120 };
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", ["Alex", "alex@example.com"], strong),
    true,
  );
  assert.equal(acceptablePassword("Alex really long password ! 724", ["Alex"], strong), false);
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", [], { score: 3, entropy: 120 }),
    false,
  );
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", [], { score: 4, entropy: 59 }),
    false,
  );
  assert.equal(
    nasPasswordSchema.safeParse({ version: 1, password: "中文".repeat(30) }).success,
    false,
  );
  assert.equal(
    nasPasswordSchema.safeParse({ version: 1, password: "strong-password\0example" }).success,
    false,
  );
});

test("NAS rename preserves an existing eight-hex suffix across username and origin changes", () => {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "https://keyway.example.com",
    OTP_SECRET: "0".repeat(32),
  });
  const id = randomUUID();
  for (const name of ["New.Name", "a".repeat(40), "中文", "A_B-9"]) {
    const renamed = nasUsername(config, id, name, "kw_previous_deadbeef");
    assert.match(renamed, /^kw_[a-z0-9]{1,17}_deadbeef$/);
    assert.ok(renamed.length <= 31);
  }
  assert.equal(nasUsername(config, id, "New.Name", "kw_previous_deadbeef"), "kw_newname_deadbeef");
  assert.equal(nasUsername(config, id, "中文", "kw_previous_deadbeef"), "kw_user_deadbeef");
  assert.equal(nasUsername(config, id, "new", "invalid_suffix"), nasUsername(config, id, "new"));
});

test("NAS groups and the account prefix come from settings; existing accounts keep theirs", () => {
  const base = {
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "https://keyway.example.com",
    OTP_SECRET: "0".repeat(32),
  };
  const defaults = readConfig(base);
  assert.deepEqual(nasGroups(defaults), { MEMBER: "keyway_members", ADMIN: "administrators" });
  const config = readConfig({
    ...base,
    NAS_MEMBER_GROUP: "lab_members",
    NAS_ADMIN_GROUP: "lab_admins",
    NAS_ACCOUNT_PREFIX: "lab-",
  });
  assert.deepEqual(nasTierGroups(config), {
    MEMBER: ["lab_members"],
    ADMIN: ["lab_members", "lab_admins"],
  });
  const id = randomUUID();
  assert.equal(nasUsername(config, id, "Some.User").slice(0, 12), "lab-someuser");
  // An account created under the old prefix is renamed within it and stays owned.
  const stored = nasUsername(defaults, id, "some.user");
  assert.match(stored, /^kw_someuser_[a-f0-9]{8}$/);
  assert.equal(nasUsername(config, id, "Other", stored), `kw_other_${stored.slice(-8)}`);
  const account: NasAccount = {
    userId: id,
    username: stored,
    nasUid: 1033,
    linkedFingerprint: null,
    tier: "MEMBER",
    status: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    errorCode: null,
    appliedEmail: null,
    attemptedKey: null,
    attempts: 0,
    nextAttemptAt: null,
    verifiedAt: null,
    leaseToken: null,
    leaseUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const remote = { uid: 1033, name: stored, description: nasMarker(config, id) };
  assert.doesNotThrow(() => assertOwnership(config, account, remote));
  for (const name of ["admin", "kw_", "kw__deadbeef", "Kw_a_deadbeef"])
    assert.throws(() =>
      assertOwnership(config, { ...account, username: name }, { ...remote, name }),
    );
});

test("production ownership needs the exact full marker and a recorded matching UID", () => {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "https://keyway.example.com",
    OTP_SECRET: "0".repeat(32),
  });
  const userId = randomUUID();
  const account: NasAccount = {
    userId,
    username: "kw_member_deadbeef",
    nasUid: 1033,
    linkedFingerprint: null,
    tier: "MEMBER",
    status: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    errorCode: null,
    appliedEmail: null,
    attemptedKey: null,
    attempts: 0,
    nextAttemptAt: null,
    verifiedAt: null,
    leaseToken: null,
    leaseUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const remote = {
    name: account.username,
    uid: 1033,
    description: `Keyway keyway.example.com:${userId}`,
  };
  assert.doesNotThrow(() => assertOwnership(config, account, remote));
  assert.throws(() => assertOwnership(config, account, { ...remote, uid: 1034 }));
  for (const origin of [
    "https://keyway.example.com:8443",
    "https://staging.example.com",
    "http://localhost:5174",
  ]) {
    assert.throws(() => assertOwnership({ ...config, PUBLIC_ORIGIN: origin }, account, remote));
  }
  for (const description of [
    `Keyway portal.example.com:${randomUUID()}`,
    remote.description + " extra",
    remote.description.slice(1),
    `Keyway foreign.test:${userId}`,
  ])
    assert.throws(() => assertOwnership(config, account, { ...remote, description }));
});

test("NAS sync is opt-in and a new Keyway administrator defaults to no NAS access", () => {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "0".repeat(32),
  });
  assert.equal(config.NAS_SYNC_ENABLED, false);
  assert.equal(
    createUserSchema.parse({
      username: "newadmin",
      email: "admin@example.test",
      displayName: "Admin",
      roles: ["admin"],
    }).nasTier,
    null,
  );
});

function permissionFixture() {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "0".repeat(32),
  });
  const target: {
    id: string;
    username: string;
    email: string;
    displayName: string;
    status: string;
    nasTier: "MEMBER" | "ADMIN" | null;
    nasAccessUpdatedAt: Date | null;
    activatedAt: Date;
    roles: { role: { key: string } }[];
  } = {
    id: randomUUID(),
    username: "target",
    email: "target@example.test",
    displayName: "Target",
    status: "ACTIVE",
    nasTier: "MEMBER",
    nasAccessUpdatedAt: new Date(0),
    activatedAt: new Date(),
    roles: [{ role: { key: "member" } }],
  };
  let admin = false;
  let verifiedAt = new Date();
  const writes: unknown[] = [];
  const models = {
    ...notificationFakes().models,
    session: {
      async findUnique() {
        return {
          id: randomUUID(),
          authMethod: "INVITE",
          verifiedAt,
          recoveryOnly: false,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86400_000),
          user: {
            ...target,
            id: randomUUID(),
            mfaRecoveryRequired: false,
            roles: admin ? [{ role: { key: "admin" } }] : [],
          },
        };
      },
      async updateMany(input: unknown) {
        writes.push(input);
        return { count: 1 };
      },
    },
    user: {
      async findUnique() {
        return { ...target };
      },
      async update({
        data,
      }: {
        data: { nasTier?: "MEMBER" | "ADMIN" | null; nasAccessUpdatedAt?: Date };
      }) {
        writes.push(data);
        Object.assign(target, data);
        return { ...target };
      },
    },
    auditEvent: {
      async create(input: unknown) {
        writes.push(input);
      },
    },
  };
  const db = {
    ...models,
    async $transaction(callback: (tx: typeof models) => Promise<unknown>) {
      return callback(models);
    },
  } as unknown as Db;
  const app = createApp({
    db,
    config,
    oauthProviders: new Map(),
  });
  const request = (input: object, signedIn = true, origin = config.PUBLIC_ORIGIN) =>
    app.request(`/api/v1/admin/users/${target.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin,
        ...(signedIn ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=fake-session` } : {}),
      },
      body: JSON.stringify(input),
    });
  return {
    target,
    writes,
    request,
    setAdmin: () => {
      admin = true;
    },
    setStale: () => {
      verifiedAt = new Date(0);
    },
  };
}

test("actual NAS permission endpoint requires a signed-in admin, same origin and recent verification", async () => {
  const f = permissionFixture();
  const input = { nasTier: "ADMIN", expectedNasTier: "MEMBER" };
  assert.equal((await f.request(input, false)).status, 401);
  assert.equal((await f.request(input)).status, 403);
  f.setAdmin();
  assert.equal((await f.request(input, true, "https://foreign.test")).status, 403);
  f.setStale();
  const response = await f.request(input);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "recent_login_required" });
  assert.equal(f.target.nasTier, "MEMBER");
  assert.equal(f.writes.length, 0);
});

test("actual NAS permission endpoint rejects stale policy and persists explicit grants and revocation", async () => {
  const f = permissionFixture();
  f.setAdmin();
  for (const input of [
    { nasTier: "ADMIN", expectedNasTier: null },
    { nasTier: "ADMIN", expectedNasTier: "ADMIN" },
  ]) {
    const response = await f.request(input);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "concurrent_change" });
  }
  assert.equal(f.writes.length, 0);
  assert.equal((await f.request({ nasTier: "ADMIN", expectedNasTier: "MEMBER" })).status, 200);
  assert.equal(f.target.nasTier, "ADMIN");
  assert.ok(f.target.nasAccessUpdatedAt!.getTime() > 0);
  assert.equal((await f.request({ nasTier: null, expectedNasTier: "ADMIN" })).status, 200);
  assert.equal(f.target.nasTier, null);
  assert.ok(
    f.target.nasAccessUpdatedAt!.getTime() > 0,
    "revocation remains opted in for reconciliation",
  );
});
