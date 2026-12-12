import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { Prisma } from "../src/generated/prisma/client.ts";
import { changeUsernameSchema } from "../src/features/account/username-routes.ts";
import { createUserSchema } from "../src/http/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";

function fixture() {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  });
  const user = {
    id: randomUUID(),
    username: "member",
    status: "ACTIVE",
    mfaRecoveryRequired: false,
  };
  const other = { ...user, id: randomUUID(), username: "other" };
  const users = [user, other];
  const audits: unknown[] = [];
  let admin = false;
  let verifiedAt = new Date();
  let recoveryOnly = false;
  let revokedAt: Date | null = null;
  let race = false;
  let failAudit = false;
  let usernameSamlApps = 0;
  let identityLockHeld = false;
  const sessionId = randomUUID();
  const models = {
    async $queryRaw(sql: TemplateStringsArray) {
      assert.equal(
        sql.join(""),
        "SELECT pg_advisory_xact_lock(hashtextextended('saml-username-nameid', 0))::text",
      );
      identityLockHeld = true;
      return [];
    },
    applicationSso: {
      async count({ where }: { where: unknown }) {
        assert.equal(
          identityLockHeld,
          true,
          "SAML guard reads must hold the shared transaction lock",
        );
        assert.deepEqual(
          where,
          {
            application: { type: "SAML" },
            settings: { path: ["nameId"], equals: "username" },
          },
          "include configured SPs even when disabled or revoked, without filtering by user roles",
        );
        return usernameSamlApps;
      },
    },
    session: {
      async findUnique() {
        return {
          id: sessionId,
          authMethod: "INVITE",
          verifiedAt,
          recoveryOnly,
          revokedAt,
          expiresAt: new Date(Date.now() + 86400_000),
          user: { ...user, roles: admin ? [{ role: { key: "admin" } }] : [] },
        };
      },
    },
    user: {
      async findUnique({ where }: { where: { id: string } }) {
        assert.equal(
          identityLockHeld,
          true,
          "read the current username only after acquiring the shared lock",
        );
        return users.find((row) => row.id === where.id) ?? null;
      },
      async updateMany({
        where,
        data,
      }: {
        where: { id: string; username: string };
        data: { username: string };
      }) {
        assert.deepEqual(Object.keys(data), ["username"], "no identity, session or role writes");
        if (race) return { count: 0 };
        const target = users.find((row) => row.id === where.id && row.username === where.username);
        if (!target) return { count: 0 };
        if (users.some((row) => row.id !== target.id && row.username === data.username))
          throw new Prisma.PrismaClientKnownRequestError("duplicate", {
            code: "P2002",
            clientVersion: "test",
          });
        target.username = data.username;
        return { count: 1 };
      },
    },
    auditEvent: {
      async create(input: unknown) {
        if (failAudit) throw new Error("audit unavailable");
        audits.push(input);
      },
    },
  };
  const db = {
    ...models,
    async $transaction(callback: (tx: typeof models) => Promise<unknown>) {
      identityLockHeld = false;
      const before = users.map((row) => ({ ...row }));
      try {
        return await callback(models);
      } catch (error) {
        users.forEach((row, index) => Object.assign(row, before[index]));
        throw error;
      }
    },
  } as unknown as Db;
  const app = createApp({
    db,
    config,
    oauthProviders: new Map(),
  });
  const request = (
    target?: string,
    input: object = {
      username: "renamed",
      expectedUsername: target ? other.username : user.username,
    },
    signedIn = true,
    origin = config.PUBLIC_ORIGIN,
  ) =>
    app.request(target ? `/api/v1/admin/users/${target}/username` : "/api/v1/me/username", {
      method: target ? "PATCH" : "POST",
      headers: {
        origin,
        "content-type": "application/json",
        ...(signedIn ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test-session` } : {}),
      },
      body: JSON.stringify(input),
    });
  return {
    user,
    other,
    audits,
    sessionId,
    request,
    setUsernameSamlApps: (count: number) => {
      usernameSamlApps = count;
    },
    setAdmin: () => {
      admin = true;
    },
    setStale: () => {
      verifiedAt = new Date(Date.now() - 600_000);
    },
    setRecovery: () => {
      recoveryOnly = true;
    },
    setRevoked: () => {
      revokedAt = new Date();
    },
    setRace: () => {
      race = true;
    },
    setFailAudit: () => {
      failAudit = true;
    },
  };
}

test("username schema retains create-user format and rejects extra identity fields", () => {
  for (const username of ["Abc", "a.b-c_d", "a", "1abc", "a b", "a".repeat(33)])
    assert.equal(
      changeUsernameSchema.safeParse({ username, expectedUsername: "member" }).success,
      createUserSchema.shape.username.safeParse(username).success,
    );
  assert.equal(
    changeUsernameSchema.safeParse({
      username: "renamed",
      expectedUsername: "member",
      id: randomUUID(),
    }).success,
    false,
  );
});

test("self and admin routes require authorization, recent reauth and same origin", async () => {
  for (const targetAdmin of [false, true]) {
    const f = fixture();
    const target = targetAdmin ? f.other.id : undefined;
    assert.equal((await f.request(target, undefined, false)).status, 401);
    assert.equal((await f.request(target, undefined, true, "https://foreign.test")).status, 403);
    if (targetAdmin) {
      assert.equal((await f.request(target)).status, 403);
      f.setAdmin();
    }
    f.setStale();
    const stale = await f.request(target);
    assert.equal(stale.status, 403);
    assert.deepEqual(await stale.json(), { error: "recent_login_required" });
    assert.equal(f.audits.length, 0);
    assert.equal(f.user.username, "member");
    assert.equal(f.other.username, "other");
  }
  for (const block of ["setRecovery", "setRevoked"] as const) {
    const f = fixture();
    f[block]();
    assert.equal((await f.request()).status, 401);
  }
});

test("self and admin rename only username, normalize it and audit immutable actor and target IDs", async () => {
  for (const targetAdmin of [false, true]) {
    const f = fixture();
    f.setAdmin();
    const target = targetAdmin ? f.other : f.user;
    const before = { ...target };
    const response = await f.request(targetAdmin ? target.id : undefined, {
      username: " New.Name ",
      expectedUsername: target.username,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.deepEqual(target, { ...before, username: "new.name" });
    assert.deepEqual(f.audits, [
      {
        data: {
          actorId: f.user.id,
          action: "user.username.change",
          targetType: "user",
          targetId: target.id,
          outcome: "success",
          detail: { previousUsername: before.username, username: "new.name" },
        },
      },
    ]);
    assert.equal(
      (await f.request(targetAdmin ? target.id : undefined)).status,
      200,
      "current session survives",
    );
  }
});

test("reject stale editors, concurrent changes, duplicate names, missing users and invalid input", async () => {
  for (const targetAdmin of [false, true]) {
    const f = fixture();
    f.setAdmin();
    const target = targetAdmin ? f.other.id : undefined;
    const expectedUsername = targetAdmin ? "other" : "member";
    const stale = await f.request(target, { username: "renamed", expectedUsername: "old-name" });
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { error: "username_conflict" });
    const duplicate = await f.request(target, {
      username: targetAdmin ? "MEMBER" : "OTHER",
      expectedUsername,
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(await duplicate.json(), { error: "username_exists" });
    for (const input of [
      { username: "1invalid", expectedUsername },
      { username: "renamed" },
      { username: "renamed", expectedUsername, roles: ["admin"] },
    ])
      assert.equal((await f.request(target, input)).status, 400);
    if (targetAdmin) assert.equal((await f.request(randomUUID())).status, 404);
    f.setRace();
    assert.equal((await f.request(target)).status, 409);
    assert.equal(f.audits.length, 0);
    assert.equal(f.user.username, "member");
    assert.equal(f.other.username, "other");
  }
});

test("audit failure rolls the rename back", async () => {
  const f = fixture();
  f.setFailAudit();
  assert.equal((await f.request()).status, 500);
  assert.equal(f.user.username, "member");
  assert.equal(f.audits.length, 0);
});

test("configured username SAML NameIDs block self and admin rename without identity or audit writes", async () => {
  for (const admin of [false, true]) {
    const f = fixture();
    f.setAdmin();
    f.setUsernameSamlApps(1);
    const response = await f.request(admin ? f.other.id : undefined);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "username_saml_identity_in_use" });
    assert.equal(f.user.username, "member");
    assert.equal(f.other.username, "other");
    assert.deepEqual(f.audits, []);
    f.setUsernameSamlApps(0);
    assert.equal(
      (await f.request(admin ? f.other.id : undefined)).status,
      200,
      "renaming works after the SP identity configuration has been migrated",
    );
  }
});

test("without username NameIDs renames work, and a blocked configuration permits a no-op", async () => {
  {
    const f = fixture();
    assert.equal((await f.request()).status, 200);
    assert.equal(f.user.username, "renamed");
  }
  const f = fixture();
  f.setUsernameSamlApps(1);
  assert.equal(
    (await f.request(undefined, { username: "member", expectedUsername: "member" })).status,
    200,
  );
  assert.equal(f.user.username, "member");
  assert.deepEqual(f.audits, []);
});
