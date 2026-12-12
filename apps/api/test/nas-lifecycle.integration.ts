import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../src/app.ts";
import { reconcileNasUser } from "../src/features/nas/sync.ts";
import type { Prisma } from "../src/generated/prisma/client.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
assert.equal(databaseUrl.protocol, "postgresql:");
assert.equal(databaseUrl.search, "", "connection overrides are not allowed");
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "local-integration-only-".repeat(2),
  NAS_SYNC_ENABLED: "false",
});
const db = createDb(databaseUrl.href);
const contender = createDb(databaseUrl.href);
const api = createApp({
  db,
  config,
  oauthProviders: new Map(),
});
const prefix = `life-${randomUUID().slice(0, 8)}`;
const ownedIds: string[] = [];
const ownedEmails: string[] = [];
const ownedRoleIds: string[] = [];

async function user(label: string, role = "member") {
  const id = randomUUID();
  const username = `${prefix}-${label}`;
  ownedIds.push(id);
  ownedEmails.push(`${username}@example.test`);
  return db.user.create({
    data: {
      id,
      username,
      email: `${username}@example.test`,
      displayName: label,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { role: { connect: { key: role } } } },
    },
  });
}
async function session(userId: string, recent = true) {
  const token = sessionToken();
  const row = await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      strongVerified: true,
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
      verifiedAt: recent ? new Date() : new Date(0),
    },
  });
  return { token, row };
}
function request(path: string, method: string, token: string | undefined, body: object) {
  return api.request(path, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      "content-type": "application/json",
      ...(token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}
async function expectError(response: Response, status: number, error: string) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function withHeldLock(
  acquire: (tx: Prisma.TransactionClient) => Promise<unknown>,
  check: () => Promise<void>,
) {
  const ready = signal();
  const release = signal();
  const holding = db.$transaction(
    async (tx) => {
      await acquire(tx);
      ready.resolve();
      await release.promise;
    },
    { timeout: 15000 },
  );
  try {
    await Promise.race([ready.promise, holding]);
    await check();
  } finally {
    release.resolve();
    await holding;
  }
}

try {
  assert.equal(
    await db.user.count({
      where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } },
    }),
    0,
    "last-admin check requires no pre-existing active admins; never modify them",
  );
  for (const key of ["admin", "member"]) {
    if (!(await db.role.findUnique({ where: { key } }))) {
      const role = await db.role.create({ data: { key, label: key } });
      ownedRoleIds.push(role.id);
    }
  }
  const admin = await user("admin", "admin");
  const member = await user("member");
  const other = await user("other");
  const adminSession = await session(admin.id);
  const memberSession = await session(member.id);
  const staleAdmin = await session(admin.id, false);
  const staleMember = await session(member.id, false);
  const policyPath = `/api/v1/admin/users/${member.id}`;
  const adminRename = `/api/v1/admin/users/${member.id}/username`;
  const binding = await db.nasAccount.create({
    data: {
      userId: member.id,
      username: `kw_member_${randomUUID().slice(0, 8)}`,
      nasUid: 4321,
      tier: "MEMBER",
      status: "ACTIVE",
      passwordSetAt: new Date(),
    },
  });
  const identity = await db.externalIdentity.create({
    data: {
      userId: member.id,
      provider: "GITHUB",
      providerUserId: randomUUID(),
      username: "old-provider-name",
    },
  });
  const memberBefore = await db.user.findUniqueOrThrow({ where: { id: member.id } });

  await expectError(
    await request("/api/v1/me/username", "POST", staleMember.token, {
      username: `${prefix}-stale`,
      expectedUsername: member.username,
    }),
    403,
    "recent_login_required",
  );
  await expectError(
    await request(adminRename, "PATCH", memberSession.token, {
      username: `${prefix}-forged`,
      expectedUsername: member.username,
    }),
    403,
    "forbidden",
  );
  for (const [path, method, token] of [
    ["/api/v1/me/username", "POST", memberSession.token],
    [adminRename, "PATCH", adminSession.token],
  ]) {
    const current = await db.user.findUniqueOrThrow({ where: { id: member.id } });
    await expectError(
      await request(path!, method!, token, {
        username: other.username,
        expectedUsername: current.username,
      }),
      409,
      "username_exists",
    );
    const renamed = `${prefix}-${method === "POST" ? "self" : "adminrename"}`;
    assert.equal(
      (
        await request(path!, method!, token, {
          username: renamed,
          expectedUsername: current.username,
        })
      ).status,
      200,
    );
    await expectError(
      await request(path!, method!, token, {
        username: `${prefix}-late`,
        expectedUsername: current.username,
      }),
      409,
      "username_conflict",
    );
    assert.equal((await db.user.findUniqueOrThrow({ where: { username: renamed } })).id, member.id);
  }
  assert.deepEqual(
    await db.nasAccount.findUniqueOrThrow({ where: { userId: member.id } }),
    binding,
  );
  assert.deepEqual(
    await db.externalIdentity.findUniqueOrThrow({ where: { id: identity.id } }),
    identity,
  );
  assert.deepEqual(
    await db.session.findUniqueOrThrow({ where: { id: memberSession.row.id } }),
    memberSession.row,
  );
  const memberAfter = await db.user.findUniqueOrThrow({ where: { id: member.id } });
  assert.deepEqual(
    { ...memberAfter, username: memberBefore.username, updatedAt: memberBefore.updatedAt },
    memberBefore,
  );

  const beforeRace = memberAfter.username;
  const names = [`${prefix}-raceone`, `${prefix}-racetwo`];
  const renamed = await Promise.all(
    names.map((username) =>
      request(adminRename, "PATCH", adminSession.token, { username, expectedUsername: beforeRace }),
    ),
  );
  assert.deepEqual(renamed.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: member.id } })).username,
    names[renamed.findIndex((r) => r.status === 200)],
  );
  assert.equal(
    await db.auditEvent.count({ where: { targetId: member.id, action: "user.username.change" } }),
    3,
  );
  await assert.rejects(db.user.delete({ where: { id: member.id } }), { code: "P2003" });
  assert.equal(await db.nasAccount.count({ where: { userId: member.id, nasUid: 4321 } }), 1);
  process.stdout.write(
    "Self/admin rename uniqueness, optimistic races and UUID/FK retention passed.\n",
  );

  const create = async (label: string, fields: object, token = adminSession.token) => {
    const username = `${prefix}-${label}`;
    const email = `${username}@example.test`;
    ownedEmails.push(email);
    return request("/api/v1/admin/users", "POST", token, {
      username,
      email,
      displayName: label,
      roles: ["member"],
      ...fields,
    });
  };
  const defaultResponse = await create("default", { roles: ["admin"] });
  assert.equal(defaultResponse.status, 201);
  const defaultUser = await db.user.findUniqueOrThrow({ where: { email: ownedEmails.at(-1)! } });
  assert.equal(defaultUser.nasTier, null);
  assert.equal(defaultUser.nasAccessUpdatedAt, null);
  const memberResponse = await create("desired", { nasTier: "MEMBER" });
  assert.equal(memberResponse.status, 201);
  const desired = await db.user.findUniqueOrThrow({ where: { email: ownedEmails.at(-1)! } });
  assert.equal(desired.status, "PENDING");
  assert.equal(desired.nasTier, "MEMBER");
  assert.ok(desired.nasAccessUpdatedAt);
  assert.equal(
    await db.nasAccount.count({ where: { userId: { in: [defaultUser.id, desired.id] } } }),
    0,
  );
  await expectError(
    await create("stalegrant", { nasTier: "ADMIN" }, staleAdmin.token),
    403,
    "recent_login_required",
  );
  await expectError(
    await create("forgedgrant", { nasTier: "ADMIN", roles: ["admin"] }, memberSession.token),
    403,
    "forbidden",
  );
  await expectError(
    await request(policyPath, "PATCH", undefined, { nasTier: "ADMIN", expectedNasTier: null }),
    401,
    "unauthorized",
  );
  await expectError(
    await request(policyPath, "PATCH", memberSession.token, {
      nasTier: "ADMIN",
      expectedNasTier: null,
    }),
    403,
    "forbidden",
  );
  await expectError(
    await request(policyPath, "PATCH", staleAdmin.token, {
      nasTier: "ADMIN",
      expectedNasTier: null,
    }),
    403,
    "recent_login_required",
  );
  await expectError(
    await request(policyPath, "PATCH", adminSession.token, {
      nasTier: "ADMIN",
      expectedNasTier: "MEMBER",
    }),
    409,
    "concurrent_change",
  );
  assert.equal(
    (
      await request(policyPath, "PATCH", adminSession.token, {
        nasTier: "MEMBER",
        expectedNasTier: null,
      })
    ).status,
    200,
  );
  const granted = await db.user.findUniqueOrThrow({ where: { id: member.id } });
  assert.equal(granted.nasTier, "MEMBER");
  assert.ok(granted.nasAccessUpdatedAt);
  await expectError(
    await request(policyPath, "PATCH", adminSession.token, {
      nasTier: "ADMIN",
      expectedNasTier: null,
    }),
    409,
    "concurrent_change",
  );
  const policies = await Promise.all(
    ["ADMIN", null].map((nasTier) =>
      request(policyPath, "PATCH", adminSession.token, { nasTier, expectedNasTier: "MEMBER" }),
    ),
  );
  assert.deepEqual(policies.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: member.id } })).nasTier,
    policies[0]!.status === 200 ? "ADMIN" : null,
  );
  assert.equal(
    await db.auditEvent.count({ where: { targetId: member.id, action: "user.update" } }),
    2,
  );
  assert.deepEqual(
    await db.nasAccount.findUniqueOrThrow({ where: { userId: member.id } }),
    binding,
    "policy API records intent without performing NAS writes",
  );

  const anotherAdmin = await user("secondadmin", "admin");
  const secondSession = await session(anotherAdmin.id);
  const demotions = await Promise.all([
    request(`/api/v1/admin/users/${admin.id}`, "PATCH", adminSession.token, { status: "DISABLED" }),
    request(`/api/v1/admin/users/${anotherAdmin.id}`, "PATCH", secondSession.token, {
      status: "DISABLED",
    }),
  ]);
  assert.deepEqual(demotions.map((r) => r.status).sort(), [200, 409]);
  const remaining = await db.user.findFirstOrThrow({
    where: {
      id: { in: [admin.id, anotherAdmin.id] },
      status: "ACTIVE",
    },
  });
  const remainingSession = await session(remaining.id);
  await expectError(
    await request(`/api/v1/admin/users/${remaining.id}`, "PATCH", remainingSession.token, {
      roles: ["member"],
      expectedRoles: ["admin"],
    }),
    409,
    "last_admin",
  );
  assert.equal(
    await db.user.count({
      where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } },
    }),
    1,
  );
  process.stdout.write(
    "Real policy persistence, authorization, concurrent conflicts and last-admin protection passed.\n",
  );

  const disabledBefore = await db.nasAccount.findMany({
    where: { userId: { in: [member.id, desired.id] } },
  });
  await Promise.all([member.id, desired.id].map((id) => reconcileNasUser(contender, config, id)));
  assert.deepEqual(
    await db.nasAccount.findMany({ where: { userId: { in: [member.id, desired.id] } } }),
    disabledBefore,
  );
  assert.equal(
    await db.auditEvent.count({ where: { actorId: { in: ownedIds }, action: "nas.sync" } }),
    0,
  );

  // Only the lock probes enable synchronization, pointing at an in-process loopback HTTPS DSM.
  const directory = mkdtempSync(join(tmpdir(), "keyway-nas-pg-test-"));
  let key: Buffer;
  let cert: Buffer;
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        join(directory, "key.pem"),
        "-out",
        join(directory, "cert.pem"),
      ],
      { stdio: "ignore" },
    );
    key = readFileSync(join(directory, "key.pem"));
    cert = readFileSync(join(directory, "cert.pem"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  let calls = 0;
  let simulateLifecycle = false;
  let committedReservationObserved = false;
  let creates = 0;
  const remoteUsers = new Map<
    string,
    { name: string; uid: number; description: string; expired: string }
  >();
  const remoteGroups = new Map([
    ["keyway_members", new Set<string>()],
    ["administrators", new Set<string>()],
  ]);
  const server = createServer({ key, cert }, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls++;
    if (simulateLifecycle) {
      const form = new URLSearchParams(body);
      const api = form.get("api");
      const method = form.get("method");
      const name = form.get("name") ?? "";
      const reply = (data: unknown = {}) => res.end(JSON.stringify({ success: true, data }));
      const error = (code: number) => res.end(JSON.stringify({ success: false, error: { code } }));
      if (api === "SYNO.API.Auth") return reply(method === "login" ? { sid: "fake-session" } : {});
      if (api === "SYNO.Core.User") {
        if (method === "list")
          return reply({ total: remoteUsers.size, users: [...remoteUsers.values()] });
        const remote = remoteUsers.get(name);
        if (method === "get") return remote ? reply({ users: [remote] }) : error(3106);
        if (method === "create") {
          // A separate PG connection must see the committed intent before DSM creates anything.
          const reservation = await db.nasAccount.findUnique({ where: { username: name } });
          if (!reservation || reservation.nasUid !== null || reservation.status !== "APPLYING")
            return error(9999);
          committedReservationObserved = true;
          creates++;
          remoteUsers.set(name, {
            name,
            uid: 9001,
            description: form.get("description")!,
            expired: form.get("expired")!,
          });
          return reply();
        }
        if (method === "set" && remote) {
          const newName = form.get("new_name");
          if (newName) {
            remoteUsers.delete(name);
            for (const group of remoteGroups.values()) if (group.delete(name)) group.add(newName);
            remote.name = newName;
            remoteUsers.set(newName, remote);
          }
          if (form.has("expired")) remote.expired = form.get("expired")!;
          return reply();
        }
      }
      if (api === "SYNO.Core.Group.Member") {
        const group = remoteGroups.get(form.get("group")!);
        if (!group) return error(9999);
        if (method === "list") return reply({ users: [...group].map((name) => ({ name })) });
        if (method === "change") {
          for (const member of JSON.parse(form.get("add_member")!) as string[]) group.add(member);
          for (const member of JSON.parse(form.get("remove_member")!) as string[])
            group.delete(member);
          return reply({ errors: [] });
        }
      }
      return error(9999);
    }
    res.end(JSON.stringify({ success: false, error: { code: 400 } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const fakeConfig = readConfig({
      DATABASE_URL: databaseUrl.href,
      PUBLIC_ORIGIN: config.PUBLIC_ORIGIN,
      OTP_SECRET: config.OTP_SECRET,
      NAS_SYNC_ENABLED: "true",
      NAS_API_ORIGIN: `https://127.0.0.1:${address.port}`,
      NAS_API_USERNAME: "fake",
      NAS_API_PASSWORD: "test-only-".repeat(5),
      NAS_API_CA_PEM: cert.toString(),
      NAS_API_SERVERNAME: "localhost",
    });
    const lockedUser = await user("locked");
    const independent = await user("independent");
    await db.user.updateMany({
      where: { id: { in: [lockedUser.id, independent.id] } },
      data: { nasTier: "MEMBER", nasAccessUpdatedAt: new Date() },
    });
    await withHeldLock(
      (tx) =>
        tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${lockedUser.id}`}, 0))::text`,
      async () => {
        await reconcileNasUser(contender, fakeConfig, lockedUser.id);
        assert.equal(calls, 0);
        assert.equal(await db.nasAccount.count({ where: { userId: lockedUser.id } }), 0);
        await reconcileNasUser(contender, fakeConfig, independent.id);
        assert.equal(calls, 1, "a different user is not fenced by the first user's lock");
      },
    );
    await reconcileNasUser(contender, fakeConfig, lockedUser.id);
    assert.equal(calls, 2, "releasing the actual PG lock lets the user reconcile");
    assert.equal(
      (await db.nasAccount.findUniqueOrThrow({ where: { userId: lockedUser.id } })).status,
      "ERROR",
    );

    const rowUser = await user("rowlock");
    await db.user.update({
      where: { id: rowUser.id },
      data: { nasTier: "MEMBER", nasAccessUpdatedAt: new Date() },
    });
    let pending: Promise<void> | undefined;
    try {
      await withHeldLock(
        (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${rowUser.id}::uuid FOR UPDATE`,
        async () => {
          pending = reconcileNasUser(contender, fakeConfig, rowUser.id);
          // Require both the advisory lock and PostgreSQL's actual blocked SELECT FOR UPDATE.
          let acquired = false;
          let rowBlocked = false;
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            const [probe] = await db.$queryRaw<{ locked: boolean }[]>`
              SELECT pg_try_advisory_xact_lock(hashtextextended(${`nas-account:${rowUser.id}`}, 0)) AS locked`;
            acquired = !probe!.locked;
            const [waiting] = await db.$queryRaw<{ count: number }[]>`
              SELECT count(*)::int AS count FROM pg_stat_activity
              WHERE datname = current_database() AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND query LIKE '%SELECT id FROM "User"%FOR UPDATE%'`;
            rowBlocked = waiting!.count > 0;
            if (acquired && rowBlocked) break;
            await delay(10);
          }
          assert.equal(acquired, true, "reconcile must acquire the per-user advisory lock");
          assert.equal(rowBlocked, true, "reconcile must actually wait for the locked User row");
          assert.equal(calls, 2, "User row lock fences external effects");
          assert.equal(await db.nasAccount.count({ where: { userId: rowUser.id } }), 0);
        },
      );
    } finally {
      await pending;
    }
    assert.equal(calls, 3);
    assert.equal(
      (await db.nasAccount.findUniqueOrThrow({ where: { userId: rowUser.id } })).status,
      "ERROR",
    );
    process.stdout.write(
      "Global disable, true PostgreSQL per-user advisory fencing and User row locking passed.\n",
    );
    simulateLifecycle = true;
    const durableUser = await user("durable");
    await db.user.update({
      where: { id: durableUser.id },
      data: { nasTier: "ADMIN", nasAccessUpdatedAt: new Date() },
    });
    let failAudit = true;
    const failingDb = contender.$extends({
      query: {
        auditEvent: {
          async create({ args, query }) {
            if (failAudit && args.data.actorId === durableUser.id) {
              failAudit = false;
              throw new Error("injected lifecycle audit failure");
            }
            return query(args);
          },
        },
      },
    });
    // The extension only injects a failure; transactions and rollback remain real PostgreSQL.
    await assert.rejects(
      reconcileNasUser(failingDb as typeof contender, fakeConfig, durableUser.id),
      /injected lifecycle audit failure/,
    );
    const reservation = await db.nasAccount.findUniqueOrThrow({
      where: { userId: durableUser.id },
    });
    assert.equal(committedReservationObserved, true);
    assert.equal(reservation.nasUid, null);
    assert.equal(reservation.status, "APPLYING");
    assert.equal(remoteUsers.get(reservation.username)!.expired, "normal");
    await db.user.update({
      where: { id: durableUser.id },
      data: { username: `renamed-${prefix}` },
    });
    failAudit = true;
    await assert.rejects(
      reconcileNasUser(failingDb as typeof contender, fakeConfig, durableUser.id),
      /injected lifecycle audit failure/,
    );
    // The claim commits before DSM, so only the identity (name, UID) must be unchanged; the
    // lease is released for the next pass.
    const afterRollback = await db.nasAccount.findUniqueOrThrow({
      where: { userId: durableUser.id },
    });
    assert.deepEqual(
      [afterRollback.username, afterRollback.nasUid, afterRollback.leaseToken],
      [reservation.username, reservation.nasUid, null],
    );
    assert.equal(remoteUsers.has(reservation.username), false);
    await db.user.update({
      where: { id: durableUser.id },
      data: { nasTier: null, nasAccessUpdatedAt: new Date() },
    });
    await reconcileNasUser(contender, fakeConfig, durableUser.id);
    const disabled = await db.nasAccount.findUniqueOrThrow({ where: { userId: durableUser.id } });
    assert.equal(disabled.status, "DISABLED");
    assert.equal(disabled.nasUid, 9001);
    assert.equal(remoteUsers.get(disabled.username)!.uid, 9001);
    assert.equal(remoteUsers.get(disabled.username)!.expired, "now");
    assert.equal(remoteGroups.get("administrators")!.has(disabled.username), false);
    assert.equal(creates, 1);
    assert.equal(
      await db.auditEvent.count({ where: { actorId: durableUser.id, action: "nas.sync" } }),
      1,
    );
    // Account removal rechecks the exact UID before detaching a previously disabled binding.
    // Only this local TLS fixture is contacted. The remote account and its data stay in place.
    const deletionApi = createApp({
      db: contender,
      config: { ...fakeConfig, NAS_USER_DELETION: "disable" },
      oauthProviders: new Map(),
    });
    const deletionAdmin = await user("deleteadmin", "admin");
    const deletionSession = await session(deletionAdmin.id);
    const remove = () =>
      deletionApi.request("/api/v1/admin/users/" + durableUser.id + "/delete", {
        method: "POST",
        headers: {
          origin: fakeConfig.PUBLIC_ORIGIN,
          "x-requested-with": "XMLHttpRequest",
          cookie: sessionCookieName(fakeConfig.PUBLIC_ORIGIN) + "=" + deletionSession.token,
        },
      });
    const remote = remoteUsers.get(disabled.username)!;
    remote.expired = "normal";
    remote.uid = 9002;
    await expectError(await remove(), 409, "nas_disable_failed");
    assert.equal(remote.expired, "normal", "a different UID is never disabled");
    assert.equal(await db.user.count({ where: { id: durableUser.id } }), 1);
    assert.equal(await db.userDeletionFollowUp.count({ where: { userId: durableUser.id } }), 0);
    remote.uid = 9001;
    const deleted = await remove();
    assert.equal(deleted.status, 200, await deleted.clone().text());
    assert.deepEqual(await deleted.json(), { ok: true, nasAction: "disabled", followUp: true });
    assert.equal(remoteUsers.get(disabled.username)?.expired, "now");
    assert.equal(remoteUsers.get(disabled.username)?.uid, 9001);
    assert.equal(creates, 1);
    assert.equal(await db.user.count({ where: { id: durableUser.id } }), 0);
    assert.equal(await db.nasAccount.count({ where: { userId: durableUser.id } }), 0);
    const reference = await db.userDeletionFollowUp.findUniqueOrThrow({
      where: { userId: durableUser.id },
    });
    assert.equal(reference.nasDisabled, true);
    assert.equal(reference.nasUid, 9001);
    await db.userDeletionFollowUp.delete({ where: { userId: durableUser.id } });
    process.stdout.write(
      "Committed reservation survived real PG create/rename rollbacks; revocation disabled the same NAS UID.\n",
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    key.fill(0);
  }
} finally {
  try {
    // Exact generated emails also recover API-created rows if a response assertion failed.
    const rows = await db.user.findMany({
      where: { OR: [{ id: { in: ownedIds } }, { email: { in: ownedEmails } }] },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id);
    await db.auditEvent.deleteMany({
      where: { OR: [{ actorId: { in: ids } }, { targetType: "user", targetId: { in: ids } }] },
    });
    await db.nasAccount.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.role.deleteMany({ where: { id: { in: ownedRoleIds } } });
  } finally {
    await Promise.all([db.$disconnect(), contender.$disconnect()]);
  }
}
