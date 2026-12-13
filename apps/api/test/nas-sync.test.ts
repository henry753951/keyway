import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { nasMarker, nasUsername, renameNasAccount } from "../src/features/nas/accounts.ts";
import { linkedFingerprint } from "../src/features/nas/linked.ts";
import { reconcileNasUser, startNasSync } from "../src/features/nas/sync.ts";
import type { NasAccount, User } from "../src/generated/prisma/client.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { notificationFakes } from "./notification-fakes.ts";

type RemoteUser = {
  name: string;
  uid: number;
  description: string;
  expired: string;
  email?: string;
};
const session = { sid: "fake-session", synotoken: "fake-token" };
type Call = {
  api: string;
  method: string;
  name: string | null;
  newName: string | null;
  expired?: string | null;
};
let tls: { key: Buffer; cert: Buffer };

before(() => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-nas-test-"));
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
    tls = {
      key: readFileSync(join(directory, "key.pem")),
      cert: readFileSync(join(directory, "cert.pem")),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
after(() => {
  tls.key.fill(0);
});

async function fixture(
  t: { after: (fn: () => Promise<void>) => void },
  settings: Record<string, string> = {},
) {
  const users = new Map<string, RemoteUser>();
  const groups = new Map([
    ["keyway_members", new Set<string>()],
    ["administrators", new Set<string>()],
    ["lab_members", new Set<string>()],
    ["lab_admins", new Set<string>()],
    ["unrelated", new Set<string>()],
  ]);
  const calls: Call[] = [];
  const edits: Record<string, string>[] = [];
  let nextUid = 2000;
  let ignoreEdit = false;
  let dropRename = false;
  let failGroup = false;
  let failAudit = false;
  let failReservation = false;
  let afterCommit: (() => void) | undefined;
  let listReply: { total: number; users: RemoteUser[] } | undefined;
  const unexpected: string[] = [];
  const server = createServer(tls, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const api = form.get("api")!;
    const method = form.get("method")!;
    const name = form.get("name");
    calls.push({ api, method, name, newName: form.get("new_name"), expired: form.get("expired") });
    const reply = (data: unknown = {}) => res.end(JSON.stringify({ success: true, data }));
    const error = (code: number) => res.end(JSON.stringify({ success: false, error: { code } }));
    res.setHeader("content-type", "application/json");
    if (req.url?.includes("?") || form.has("_sid") || form.has("SynoToken")) {
      unexpected.push("DSM credentials belong in headers only");
      return error(119);
    }
    if (api === "SYNO.API.Auth" && method === "login") return reply(session);
    if (
      req.headers.cookie !== "id=" + session.sid ||
      req.headers["x-syno-token"] !== session.synotoken
    ) {
      unexpected.push("missing DSM session cookie or anti-CSRF header");
      return error(119);
    }
    if (api === "SYNO.API.Auth" && method === "logout") return reply();
    if (api === "SYNO.Core.User") {
      const user = users.get(name ?? "");
      if (method === "list") {
        if (
          form.get("type") !== "local" ||
          form.get("offset") !== "0" ||
          form.get("limit") !== "1000" ||
          form.get("additional") !== JSON.stringify(["uid", "description"])
        ) {
          unexpected.push("invalid User.list contract");
          return error(9999);
        }
        return reply(listReply ?? { total: users.size, users: [...users.values()].slice(0, 1000) });
      }
      if (method === "get") return user ? reply({ users: [user] }) : error(3106);
      if (method === "create") {
        if (!name || users.has(name)) return error(400);
        users.set(name, {
          name,
          uid: nextUid++,
          description: form.get("description")!,
          expired: form.get("expired")!,
        });
        return reply();
      }
      if (method === "set") {
        edits.push(Object.fromEntries(form));
        if (!user) return error(3106);
        if (ignoreEdit) {
          ignoreEdit = false;
          return reply();
        }
        const target = form.get("new_name");
        if (target) {
          if (users.has(target)) return error(400);
          users.delete(user.name);
          for (const members of groups.values()) if (members.delete(user.name)) members.add(target);
          user.name = target;
          users.set(target, user);
          if (dropRename) {
            dropRename = false;
            res.destroy();
            return;
          }
        }
        if (form.has("expired")) user.expired = form.get("expired")!;
        if (form.has("email")) user.email = form.get("email")!;
        return reply();
      }
    }
    if (api === "SYNO.Core.Group.Member") {
      const members = groups.get(form.get("group")!);
      if (!members) return error(400);
      if (method === "list") return reply({ users: [...members].map((name) => ({ name })) });
      if (method === "change") {
        if (failGroup) {
          failGroup = false;
          return reply({ errors: [{ code: 400 }] });
        }
        for (const name of JSON.parse(form.get("add_member")!) as string[]) members.add(name);
        for (const name of JSON.parse(form.get("remove_member")!) as string[]) members.delete(name);
        return reply({ errors: [] });
      }
    }
    unexpected.push(`${api}.${method}`);
    return error(9999);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    assert.deepEqual(
      unexpected,
      [],
      "mock must reject unmodelled DSM operations, including deletion",
    );
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "https://keyway.example.com",
    OTP_SECRET: "x".repeat(32),
    NAS_SYNC_ENABLED: "true",
    NAS_API_ORIGIN: `https://127.0.0.1:${address.port}`,
    NAS_API_USERNAME: "test-connector",
    NAS_API_PASSWORD: "fake-test-password-".repeat(3),
    NAS_API_CA_PEM: tls.cert.toString(),
    NAS_API_SERVERNAME: "localhost",
    ...settings,
  });
  const user: Pick<
    User,
    "id" | "username" | "email" | "status" | "nasTier" | "nasAccessUpdatedAt" | "updatedAt"
  > = {
    id: randomUUID(),
    username: "member",
    email: "member@example.test",
    status: "ACTIVE",
    nasTier: "MEMBER",
    nasAccessUpdatedAt: new Date(),
    updatedAt: new Date(0),
  };
  // These are the only Prisma methods reconciliation may use; no real connection is constructed.
  const state: {
    account: NasAccount | null;
    locked: boolean;
    available: boolean;
    transactions: number;
    vaultCleared: number;
  } = {
    account: null,
    locked: false,
    available: true,
    transactions: 0,
    vaultCleared: 0,
  };
  const audits: unknown[] = [];
  const sql: string[] = [];
  const notices = notificationFakes();
  const models = {
    ...notices.models,
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const query = strings.join("?");
      sql.push(query);
      if (query.includes("pg_try_advisory_xact_lock")) {
        assert.deepEqual(values, [`nas-account:${user.id}`]);
        if (state.locked || !state.available) return [{ locked: false }];
        state.locked = true;
        return [{ locked: true }];
      }
      assert.match(query, /SELECT id FROM "User" WHERE id = .*::uuid FOR UPDATE/);
      assert.equal(state.locked, true);
      assert.deepEqual(values, [user.id]);
      return [{ id: user.id }];
    },
    user: {
      async findUnique() {
        return { ...user };
      },
      async findMany() {
        throw new Error("enabled background worker not used by this fixture");
      },
    },
    // No saved connection: the settings come from the test's env config alone.
    nasConnection: {
      async findUnique() {
        return null;
      },
    },
    nasAccount: {
      async findUnique() {
        return state.account && { ...state.account };
      },
      async create({ data }: { data: Pick<NasAccount, "userId" | "username" | "tier"> }) {
        if (failReservation) throw new Error("reservation failed");
        assert.equal(state.account, null);
        state.account = {
          ...data,
          nasUid: null,
          linkedFingerprint: null,
          status: "APPLYING",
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
        return { ...state.account };
      },
      async updateMany({
        where,
        data,
      }: {
        where: { leaseToken: string };
        data: Partial<NasAccount>;
      }) {
        if (!state.account || state.account.leaseToken !== where.leaseToken) return { count: 0 };
        Object.assign(state.account, data, { updatedAt: new Date() });
        return { count: 1 };
      },
      async update({
        data,
      }: {
        data: Omit<Partial<NasAccount>, "version"> & { version?: { increment: number } };
      }) {
        assert.ok(state.account);
        const { version, ...fields } = data;
        Object.assign(state.account, fields, { updatedAt: new Date() });
        if (version) state.account.version += version.increment;
        return { ...state.account };
      },
    },
    nasPasswordVault: {
      async deleteMany() {
        state.vaultCleared++;
        return { count: 0 };
      },
    },
    auditEvent: {
      async create(input: unknown) {
        if (failAudit) {
          failAudit = false;
          throw new Error("injected audit failure");
        }
        audits.push(input);
      },
    },
  };
  const db = {
    ...models,
    async $transaction(callback: (tx: typeof models) => Promise<unknown>) {
      state.transactions++;
      // Contending transactions get a failed try-lock, as they would on separate PG connections.
      if (state.locked) return callback(models);
      const before = structuredClone(state.account);
      const auditCount = audits.length;
      try {
        const result = await callback(models);
        const after = afterCommit;
        afterCommit = undefined;
        after?.();
        return result;
      } catch (error) {
        state.account = before;
        audits.length = auditCount;
        throw error;
      } finally {
        state.locked = false;
      }
    },
  } as unknown as Db;
  const reconcile = () => reconcileNasUser(db, config, user.id);
  return {
    config,
    db,
    user,
    state,
    users,
    groups,
    calls,
    edits,
    ignoreNextEdit: () => {
      ignoreEdit = true;
    },
    async link() {
      const remote = {
        name: "legacy.member",
        uid: 3041,
        description: "Original directory ID 28",
        expired: "normal",
        email: user.email,
      };
      users.set(remote.name, remote);
      groups.get("administrators")!.add(remote.name);
      groups.get("unrelated")!.add(remote.name);
      const row = await models.nasAccount.create({
        data: { userId: user.id, username: remote.name, tier: "MEMBER" },
      });
      state.account = {
        ...row,
        linkedFingerprint: linkedFingerprint(config, user.id, remote),
        nasUid: remote.uid,
        status: "ACTIVE",
        appliedEmail: remote.email,
        verifiedAt: new Date(0),
      };
      return remote;
    },
    audits,
    sql,
    notifications: notices.notifications,
    reconcile,
    dropNextRename: () => {
      dropRename = true;
    },
    failNextGroup: () => {
      failGroup = true;
    },
    failNextAudit: () => {
      failAudit = true;
    },
    setReservationFailure: (value: boolean) => {
      failReservation = value;
    },
    afterNextCommit: (action: () => void) => {
      afterCommit = action;
    },
    setListReply: (value: { total: number; users: RemoteUser[] }) => {
      listReply = structuredClone(value);
    },
  };
}

test("linked accounts keep their original identity and permissions when the Keyway profile changes", async (t) => {
  const f = await fixture(t);
  const remote = await f.link();
  const before = structuredClone(remote);
  const groups = structuredClone(f.groups);
  f.user.username = "new-keyway-name";
  await f.reconcile();
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.ok(f.calls.some((call) => call.method === "get"));
  assert.deepEqual(f.edits, []);
  f.user.email = "new@example.test";
  await f.reconcile();
  assert.equal(f.state.account!.appliedEmail, f.user.email);
  f.state.account!.verifiedAt = new Date(0);
  await f.reconcile();
  assert.deepEqual(f.edits, [
    {
      api: "SYNO.Core.User",
      method: "set",
      version: "1",
      name: before.name,
      email: f.user.email,
      notify_by_email: "false",
    },
  ]);
  assert.deepEqual(remote, { ...before, email: f.user.email });
  assert.equal(f.state.account!.username, before.name);
  assert.equal(f.state.account!.nasUid, before.uid);
  assert.deepEqual(f.groups, groups);
  assert.ok(f.calls.every(({ method }) => ["get", "login", "logout", "set"].includes(method)));
});

test("pending linked users remain untouched until activation, including after taking the lease", async (t) => {
  for (const afterClaim of [false, true]) {
    const f = await fixture(t);
    const remote = await f.link();
    const before = structuredClone(remote);
    f.user.email = "waiting@example.test";
    if (afterClaim)
      f.afterNextCommit(() => {
        f.user.status = "PENDING";
      });
    else f.user.status = "PENDING";
    await f.reconcile();
    assert.deepEqual(f.edits, []);
    assert.deepEqual(remote, before);
    assert.equal(f.state.account!.leaseToken, null);
    f.user.status = "ACTIVE";
    await f.reconcile();
    assert.equal(remote.email, f.user.email);
    assert.equal(f.state.account!.status, "ACTIVE");
  }
});

test("only explicit revocation expires a linked user, preserving unrelated groups and original credentials", async (t) => {
  for (const action of ["disable", "revoke", "revoke-pending"]) {
    const f = await fixture(t);
    const remote = await f.link();
    const before = structuredClone(remote);
    const groups = structuredClone(f.groups);
    if (action === "disable") f.user.status = "DISABLED";
    else f.user.nasTier = null;
    if (action === "revoke-pending") f.user.status = "PENDING";
    f.user.email = "ignored@example.test";
    await f.reconcile();
    assert.equal(f.state.account!.status, "DISABLED");
    await f.reconcile();
    f.user.status = "ACTIVE";
    f.user.nasTier = "MEMBER";
    await f.reconcile();
    assert.notEqual(f.state.account!.status, "ACTIVE");
    assert.deepEqual(f.edits, [
      {
        api: "SYNO.Core.User",
        method: "set",
        version: "1",
        name: before.name,
        expired: "now",
      },
    ]);
    assert.deepEqual(remote, { ...before, expired: "now" });
    assert.deepEqual(f.groups, groups);
    assert.ok(f.calls.every(({ method }) => ["get", "login", "logout", "set"].includes(method)));
  }
});

test("linked sync verifies writes against DSM even after an apparent success", async (t) => {
  for (const change of ["email", "disable"]) {
    const f = await fixture(t);
    const remote = await f.link();
    const before = structuredClone(remote);
    if (change === "disable") f.user.status = "DISABLED";
    else f.user.email = "edited@example.test";
    f.ignoreNextEdit();
    await f.reconcile();
    assert.equal(f.edits.length, 1);
    assert.deepEqual(remote, before);
    assert.equal(f.state.account!.status, "ERROR");
    assert.equal(f.state.account!.appliedEmail, before.email);
    assert.ok(f.state.account!.nextAttemptAt);
  }
});

test("linked refresh and revocation reject missing, replaced or changed accounts without any writes", async (t) => {
  for (const fault of [
    "missing",
    "name",
    "uid",
    "marker",
    "origin",
    "owner",
    "connector",
    "disabled",
  ]) {
    const f = await fixture(t);
    const remote = await f.link();
    const row = f.state.account!;
    if (fault === "missing") f.users.clear();
    if (fault === "name") remote.name = "someone-else";
    if (fault === "uid") remote.uid++;
    if (fault === "marker") remote.description += " edited";
    if (fault === "connector") f.config.NAS_API_USERNAME = remote.name.toUpperCase();
    if (fault === "owner")
      row.linkedFingerprint = linkedFingerprint(f.config, randomUUID(), remote);
    if (fault === "disabled") remote.expired = "now";
    if (fault === "origin")
      row.linkedFingerprint = linkedFingerprint(
        { ...f.config, NAS_API_ORIGIN: "https://other.example.test" },
        f.user.id,
        remote,
      );
    f.user.email = "changed@example.test";
    const before = structuredClone(f.users);
    await f.reconcile();
    assert.equal(f.state.account!.status, "ERROR", fault);
    assert.ok(f.state.account!.errorCode, fault);
    if (fault !== "disabled") {
      f.user.nasTier = null;
      await f.reconcile();
      assert.equal(f.state.account!.status, "ERROR", fault);
    }
    assert.deepEqual(f.users, before, fault);
    assert.ok(
      f.calls.every(({ method }) => ["login", "get", "logout"].includes(method)),
      fault,
    );
  }
});

test("configured groups and prefix are the only ones Keyway writes", async (t) => {
  const f = await fixture(t, {
    NAS_MEMBER_GROUP: "lab_members",
    NAS_ADMIN_GROUP: "lab_admins",
    NAS_ACCOUNT_PREFIX: "lab-",
  });
  Object.assign(f.user, { nasTier: "ADMIN" });
  await f.reconcile();
  const name = f.state.account!.username;
  assert.match(name, /^lab-member_[a-f0-9]{8}$/);
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.groups.get("lab_members")!.has(name), true);
  assert.equal(f.groups.get("lab_admins")!.has(name), true);
  assert.equal(f.groups.get("keyway_members")!.has(name), false);
  assert.equal(f.groups.get("administrators")!.has(name), false);
});

test("NAS create, promote, demote, revoke and reactivate retain UID and unrelated membership", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  const name = f.state.account!.username;
  const uid = f.state.account!.nasUid;
  assert.ok(uid);
  f.groups.get("unrelated")!.add(name);
  for (const step of [
    { tier: "ADMIN", status: "ACTIVE", enabled: true },
    { tier: "MEMBER", status: "ACTIVE", enabled: true },
    { tier: "MEMBER", status: "DISABLED", enabled: false },
    { tier: "MEMBER", status: "ACTIVE", enabled: true },
    { tier: null, status: "ACTIVE", enabled: false },
    { tier: "MEMBER", status: "ACTIVE", enabled: true },
  ] as const) {
    Object.assign(f.user, {
      nasTier: step.tier,
      status: step.status,
      updatedAt: new Date(Date.now() + 1000),
    });
    await f.reconcile();
    assert.equal(f.state.account!.status, step.enabled ? "ACTIVE" : "DISABLED");
    // Disabling removes any stored copy of the SMB password.
    if (!step.enabled) assert.ok(f.state.vaultCleared > 0);
    assert.equal(f.state.account!.nasUid, uid);
    assert.equal(f.users.get(name)!.uid, uid);
    assert.equal(f.users.get(name)!.expired, step.enabled ? "normal" : "now");
    // Admins are lab members too: in both managed groups.
    assert.equal(f.groups.get("keyway_members")!.has(name), step.enabled);
    assert.equal(f.groups.get("administrators")!.has(name), step.enabled && step.tier === "ADMIN");
    assert.equal(f.groups.get("unrelated")!.has(name), true);
  }
  assert.equal(f.calls.filter((c) => c.method === "create").length, 1);
  assert.equal(f.users.size, 1);
  assert.equal(f.audits.length, 7);
  // The owner hears when NAS access starts and stops, never about a tier change or re-check.
  assert.deepEqual(
    f.notifications.map((row) => [row.topic, row.recipientId]),
    [
      "account.nas_enabled",
      "account.nas_disabled",
      "account.nas_enabled",
      "account.nas_disabled",
      "account.nas_enabled",
    ].map((topic) => [topic, f.user.id]),
  );
});

test("unchanged successful assignment stays idle even when its timestamp is old", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  f.state.account!.updatedAt = new Date(Date.now() - 86400_000);
  f.user.updatedAt = new Date(0);
  const before = {
    calls: f.calls.length,
    version: f.state.account!.version,
    audits: f.audits.length,
  };
  await f.reconcile();
  assert.deepEqual(
    { calls: f.calls.length, version: f.state.account!.version, audits: f.audits.length },
    before,
  );
});

test("matching ACTIVE assignment with no recorded UID re-verifies the owned NAS account", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  const username = f.state.account!.username;
  const uid = f.state.account!.nasUid;
  assert.ok(uid);
  f.state.account!.nasUid = null;
  const calls = f.calls.length;
  await f.reconcile();
  assert.ok(f.calls.slice(calls).some((call) => call.method === "get" && call.name === username));
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.state.account!.nasUid, uid);
  assert.equal(f.users.get(username)!.uid, uid);
  assert.equal(f.calls.filter((call) => call.method === "create").length, 1);
  const verifiedCalls = f.calls.length;
  await f.reconcile();
  assert.equal(f.calls.length, verifiedCalls, "verified steady state becomes idle again");
});

test("disabled global switch, unconfigured connector, pending, disabled, no-access and uncertain legacy users do not call DSM", async (t) => {
  const f = await fixture(t);
  await reconcileNasUser(f.db, { ...f.config, NAS_SYNC_ENABLED: false }, f.user.id);
  startNasSync(f.db, { ...f.config, NAS_SYNC_ENABLED: false });
  const { NAS_API_ORIGIN: _origin, ...unconfigured } = f.config;
  await reconcileNasUser(f.db, unconfigured, f.user.id);
  startNasSync(f.db, unconfigured);
  assert.equal(f.state.transactions, 0);
  for (const policy of [
    { status: "PENDING", nasTier: "ADMIN", nasAccessUpdatedAt: new Date() },
    { status: "DISABLED", nasTier: "ADMIN", nasAccessUpdatedAt: new Date() },
    { status: "ACTIVE", nasTier: null, nasAccessUpdatedAt: new Date() },
    { status: "ACTIVE", nasTier: "ADMIN", nasAccessUpdatedAt: null },
  ]) {
    Object.assign(f.user, policy);
    await f.reconcile();
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.account, null);
  assert.equal(f.audits.length, 0);
  Object.assign(f.user, { nasTier: "MEMBER", nasAccessUpdatedAt: new Date() });
  await f.reconcile();
  f.user.nasAccessUpdatedAt = null;
  f.user.status = "DISABLED";
  const calls = f.calls.length;
  await f.reconcile();
  assert.equal(f.calls.length, calls, "legacy binding with no policy timestamp is not touched");
});

test("advisory try-lock rejects contention and concurrent reconcile creates only once", async (t) => {
  const f = await fixture(t);
  f.state.available = false;
  await f.reconcile();
  assert.equal(f.sql.length, 1);
  assert.equal(f.calls.length, 0);
  f.state.available = true;
  await Promise.all([f.reconcile(), f.reconcile()]);
  assert.equal(f.calls.filter((c) => c.method === "create").length, 1);
  assert.equal(f.audits.length, 1);
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.ok(f.sql.some((q) => q.includes("FOR UPDATE")));
});

test("partial group failure stays disabled, records ERROR, cools down then retries without duplicate create", async (t) => {
  const f = await fixture(t);
  f.failNextGroup();
  await f.reconcile();
  assert.equal(f.state.account!.status, "ERROR");
  assert.equal(f.state.account!.errorCode, "nas_group_update_failed");
  const remote = f.users.get(f.state.account!.username)!;
  assert.equal(remote.expired, "now");
  const count = f.calls.length;
  await f.reconcile();
  assert.equal(f.calls.length, count);
  f.state.account!.nextAttemptAt = new Date(Date.now() - 1);
  await f.reconcile();
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.state.account!.errorCode, null);
  assert.equal(f.state.account!.nasUid, remote.uid);
  assert.equal(f.calls.filter((c) => c.method === "create").length, 1);
  assert.equal(f.audits.length, 2);
});

test("rename uses DSM User.set new_name and recovers a dropped response with the same UID", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  const original = { ...f.state.account! };
  f.user.username = "renamed.user";
  f.user.updatedAt = new Date(Date.now() + 1000);
  const target = nasUsername(f.config, f.user.id, f.user.username, original.username);
  f.dropNextRename();
  await f.reconcile();
  assert.equal(f.state.account!.status, "ERROR");
  assert.equal(f.users.has(original.username), false);
  assert.equal(f.users.get(target)!.uid, original.nasUid);
  assert.equal(f.users.get(target)!.expired, "now");
  f.user.updatedAt = new Date(0);
  f.state.account!.nextAttemptAt = new Date(Date.now() - 1);
  await f.reconcile();
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.state.account!.username, target);
  assert.equal(f.state.account!.nasUid, original.nasUid);
  assert.equal(f.users.get(target)!.expired, "normal");
  assert.equal(f.calls.filter((c) => c.newName === target && c.method === "set").length, 1);
  assert.equal(f.calls.filter((c) => c.method === "create").length, 1);
});

test("failed rename observes ERROR cooldown even while the desired username differs", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  f.user.username = "renamed";
  f.dropNextRename();
  await f.reconcile();
  assert.equal(f.state.account!.status, "ERROR");
  const calls = f.calls.length;
  await f.reconcile();
  assert.equal(f.calls.length, calls, "a username mismatch must not bypass the 60-second cooldown");
});

test("reconcile rejects an occupied unowned account without modifying it or creating a replacement", async (t) => {
  const f = await fixture(t);
  const name = nasUsername(f.config, f.user.id, f.user.username);
  const remote = { name, uid: 9000, description: "Existing NAS owner", expired: "normal" };
  f.users.set(name, remote);
  await f.reconcile();
  assert.equal(f.state.account!.status, "ERROR");
  assert.equal(f.state.account!.errorCode, "nas_account_not_owned");
  assert.deepEqual(f.users.get(name), remote);
  assert.equal(
    f.calls.some((c) => c.method === "set" || c.method === "create"),
    false,
  );
});

test("a re-check after a sign-in or profile update never disables a signed-in account", async (t) => {
  const f = await fixture(t);
  f.user.nasTier = "ADMIN";
  await f.reconcile();
  const name = f.state.account!.username;
  const before = f.calls.length;
  // A sign-in touches User.updatedAt without changing NAS access.
  f.user.updatedAt = new Date(Date.now() + 1000);
  await f.reconcile();
  const disabling = f.calls
    .slice(before)
    .filter((c) => c.api === "SYNO.Core.User" && c.method === "set" && c.expired === "now");
  assert.deepEqual(disabling, []);
  assert.equal(f.users.get(name)!.expired, "normal");
  assert.equal(f.groups.get("keyway_members")!.has(name), true);
  assert.equal(f.groups.get("administrators")!.has(name), true);
});

test("a failed demotion disables the account before changing either managed group", async (t) => {
  const f = await fixture(t);
  f.user.nasTier = "ADMIN";
  await f.reconcile();
  const name = f.state.account!.username;
  const uid = f.state.account!.nasUid;
  assert.equal(f.groups.get("administrators")!.has(name), true);
  f.user.nasTier = "MEMBER";
  f.failNextGroup();
  await f.reconcile();
  assert.equal(f.state.account!.status, "ERROR");
  assert.equal(f.users.get(name)!.expired, "now");
  assert.equal(f.groups.get("administrators")!.has(name), true);
  f.state.account!.nextAttemptAt = new Date(Date.now() - 1);
  await f.reconcile();
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.users.get(name)!.uid, uid);
  assert.equal(f.groups.get("administrators")!.has(name), false);
  assert.equal(f.groups.get("keyway_members")!.has(name), true);
});

test("rename fails closed on invalid targets, unexpected owner, UID changes and occupied target", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  const account = { ...f.state.account! };
  const target = nasUsername(f.config, f.user.id, "new", account.username);
  const sid = session;
  const calls = f.calls.length;
  for (const invalid of [
    "student",
    "kw_new_00000000",
    target.toUpperCase(),
    `kw_${"a".repeat(18)}_${account.username.slice(-8)}`,
  ])
    await assert.rejects(
      renameNasAccount(f.config, sid, account, invalid),
      /nas_account_not_owned/,
    );
  await assert.rejects(
    renameNasAccount(f.config, sid, { ...account, nasUid: null }, target),
    /nas_account_not_owned/,
  );
  assert.equal(f.calls.length, calls);
  const remote = f.users.get(account.username)!;
  const marker = remote.description;
  for (const description of [
    "Original NAS user",
    marker + " extra",
    nasMarker(f.config, randomUUID()),
  ]) {
    remote.description = description;
    await assert.rejects(renameNasAccount(f.config, sid, account, target), /nas_account_not_owned/);
  }
  remote.description = marker;
  remote.uid++;
  await assert.rejects(renameNasAccount(f.config, sid, account, target), /nas_account_not_owned/);
  remote.uid = account.nasUid!;
  f.users.set(target, { ...remote, name: target, uid: remote.uid + 1 });
  await assert.rejects(renameNasAccount(f.config, sid, account, target), /nas_username_exists/);
  assert.equal(
    f.calls.slice(calls).some((c) => c.method === "set"),
    false,
  );
});

test("lost-response recovery rejects target with another UID or non-exact owner marker", async (t) => {
  const f = await fixture(t);
  await f.reconcile();
  const account = { ...f.state.account! };
  const original = f.users.get(account.username)!;
  const target = nasUsername(f.config, f.user.id, "new", account.username);
  f.users.delete(account.username);
  const calls = f.calls.length;
  for (const changed of [
    { uid: original.uid + 1, description: original.description },
    { uid: original.uid, description: original.description + " extra" },
    { uid: original.uid, description: nasMarker(f.config, randomUUID()) },
  ]) {
    f.users.set(target, { ...original, ...changed, name: target });
    await assert.rejects(
      renameNasAccount(f.config, session, account, target),
      /nas_account_not_owned/,
    );
  }
  assert.equal(
    f.calls.slice(calls).some((c) => c.method !== "get"),
    false,
  );
});

test("partial create recovers UID before a later Keyway rename and preserves the suffix", async (t) => {
  const f = await fixture(t);
  f.failNextGroup();
  await f.reconcile();
  const oldName = f.state.account!.username;
  const uid = f.users.get(oldName)!.uid;
  assert.equal(f.state.account!.status, "ERROR");
  assert.equal(f.state.account!.nasUid, null);
  f.user.username = "renamed";
  f.user.updatedAt = new Date(Date.now() + 1000);
  await f.reconcile();
  const renamed = nasUsername(f.config, f.user.id, f.user.username, oldName);
  assert.equal(f.state.account!.username, renamed);
  assert.equal(f.state.account!.nasUid, uid);
  assert.equal(f.state.account!.status, "ACTIVE");
  assert.equal(f.users.has(oldName), false);
  assert.equal(f.users.get(renamed)!.uid, uid);
  assert.equal(f.users.get(renamed)!.expired, "normal");
  assert.equal(f.calls.filter((call) => call.method === "create").length, 1);
});

test("rollback after remote rename recovers the recorded UID for enable, revoke and disable", async (t) => {
  for (const policy of ["enable", "revoke", "disable"] as const) {
    const f = await fixture(t);
    f.user.nasTier = "ADMIN";
    await f.reconcile();
    const initialCalls = f.calls.length;
    const original = { ...f.state.account! };
    f.user.username = "first-rename";
    f.user.updatedAt = new Date(Date.now() + 1000);
    const remoteName = nasUsername(f.config, f.user.id, f.user.username, original.username);
    f.failNextAudit();
    await assert.rejects(f.reconcile(), /injected audit failure/);
    // The claim (APPLYING) is committed before DSM; the failed commit leaves the identity as it
    // was and releases the lease so the next pass retries at once.
    const { username, nasUid, leaseToken } = f.state.account!;
    assert.deepEqual(
      { username, nasUid, leaseToken },
      { username: original.username, nasUid: original.nasUid, leaseToken: null },
      "transaction rolls back its name and UID writes",
    );
    assert.equal(f.users.get(remoteName)!.expired, "normal");
    assert.equal(f.groups.get("administrators")!.has(remoteName), true);
    f.user.username = "second-rename";
    if (policy === "revoke") f.user.nasTier = null;
    if (policy === "disable") f.user.status = "DISABLED";
    await f.reconcile();
    const expected =
      policy === "enable"
        ? nasUsername(f.config, f.user.id, f.user.username, original.username)
        : remoteName;
    assert.equal(f.state.account!.status, policy === "enable" ? "ACTIVE" : "DISABLED");
    assert.equal(f.state.account!.username, expected);
    assert.equal(f.state.account!.nasUid, original.nasUid);
    assert.equal(f.users.get(expected)!.uid, original.nasUid);
    assert.equal(f.users.get(expected)!.expired, policy === "enable" ? "normal" : "now");
    assert.equal(f.groups.get("administrators")!.has(expected), policy === "enable");
    assert.equal(f.calls.filter((call) => call.method === "create").length, 1);
    assert.equal(
      f.calls
        .slice(initialCalls)
        .filter((call) => call.method === "list" && call.api === "SYNO.Core.User").length,
      1,
    );
  }
});

test("missing-name recovery rejects foreign, wrong UID, wrong suffix, ambiguous and incomplete listings", async (t) => {
  for (const fault of [
    "foreign-origin",
    "foreign-user",
    "wrong-uid",
    "wrong-suffix",
    "ambiguous",
    "incomplete",
    "too-many",
    "stale",
    "stale-owner",
    "stale-missing",
  ] as const) {
    const f = await fixture(t);
    await f.reconcile();
    const original = { ...f.state.account! };
    const previous = f.users.get(original.username)!;
    f.users.delete(original.username);
    const recovered = {
      ...previous,
      name: nasUsername(f.config, f.user.id, "renamed", original.username),
    };
    if (fault === "foreign-origin")
      recovered.description = nasMarker(
        { ...f.config, PUBLIC_ORIGIN: "https://foreign.test" },
        f.user.id,
      );
    if (fault === "foreign-user") recovered.description = nasMarker(f.config, randomUUID());
    if (fault === "wrong-uid") recovered.uid++;
    if (fault === "wrong-suffix")
      recovered.name = `kw_renamed_${original.username.endsWith("00000000") ? "11111111" : "00000000"}`;
    f.users.set(recovered.name, recovered);
    if (fault === "ambiguous")
      f.users.set(`kw_duplicate_${original.username.slice(-8)}`, {
        ...recovered,
        name: `kw_duplicate_${original.username.slice(-8)}`,
      });
    if (fault === "incomplete") f.setListReply({ total: 2, users: [recovered] });
    if (fault === "too-many") f.setListReply({ total: 1001, users: [recovered] });
    if (fault === "stale") {
      f.setListReply({ total: 1, users: [recovered] });
      recovered.uid++;
    }
    if (fault === "stale-owner" || fault === "stale-missing") {
      f.setListReply({ total: 1, users: [recovered] });
      if (fault === "stale-owner") recovered.description += " extra";
      else f.users.delete(recovered.name);
    }
    const remoteBefore = structuredClone([...f.users.entries()]);
    const calls = f.calls.length;
    f.user.nasTier = null;
    await f.reconcile();
    assert.equal(f.state.account!.status, "ERROR", fault);
    assert.equal(f.state.account!.username, original.username, fault);
    assert.equal(f.state.account!.nasUid, original.nasUid, fault);
    assert.deepEqual([...f.users.entries()], remoteBefore, fault);
    assert.equal(
      f.calls
        .slice(calls)
        .some(
          (call) => call.method === "set" || call.method === "create" || call.method === "change",
        ),
      false,
      fault,
    );
  }
});

test("null-UID recovery never adopts other-origin or foreign accounts even after a remote rename", async (t) => {
  for (const fault of [
    "other-origin",
    "foreign",
    "missing-old-name-other-origin",
    "missing-old-name-foreign",
  ] as const) {
    const f = await fixture(t);
    f.failNextGroup();
    await f.reconcile();
    const original = { ...f.state.account! };
    const remote = f.users.get(original.username)!;
    if (fault.endsWith("other-origin"))
      remote.description = nasMarker(
        { ...f.config, PUBLIC_ORIGIN: "https://staging.example.com" },
        f.user.id,
      );
    if (fault.endsWith("foreign")) remote.description = nasMarker(f.config, randomUUID());
    if (fault.startsWith("missing-old-name")) {
      f.users.delete(original.username);
      remote.name = nasUsername(f.config, f.user.id, "other", original.username);
      f.users.set(remote.name, remote);
    }
    f.user.username = "renamed";
    f.user.updatedAt = new Date(Date.now() + 1000);
    const calls = f.calls.length;
    await f.reconcile();
    assert.equal(f.state.account!.status, "ERROR", fault);
    assert.equal(f.state.account!.nasUid, null, fault);
    assert.equal(f.state.account!.username, original.username, fault);
    assert.equal(
      f.calls.slice(calls).some((call) => ["set", "create", "change"].includes(call.method)),
      false,
      fault,
    );
  }
});

test("first-create audit rollback retains the reservation so revocation disables the same UID", async (t) => {
  const f = await fixture(t);
  f.user.nasTier = "ADMIN";
  f.failNextAudit();
  await assert.rejects(f.reconcile(), /injected audit failure/);
  const reservation = { ...f.state.account! };
  assert.ok(reservation.username);
  assert.equal(reservation.status, "APPLYING");
  assert.equal(reservation.nasUid, null);
  const uid = f.users.get(reservation.username)!.uid;
  assert.equal(f.users.get(reservation.username)!.expired, "normal");
  assert.equal(f.groups.get("administrators")!.has(reservation.username), true);
  f.user.nasTier = null;
  await f.reconcile();
  assert.equal(f.state.account!.status, "DISABLED");
  assert.equal(f.state.account!.nasUid, uid);
  assert.equal(f.users.get(reservation.username)!.expired, "now");
  assert.equal(f.groups.get("administrators")!.has(reservation.username), false);
  assert.equal(f.calls.filter((call) => call.method === "create").length, 1);
});

test("two remote successes followed by rollbacks retain enough ownership to revoke a renamed unknown UID", async (t) => {
  const f = await fixture(t);
  f.user.nasTier = "ADMIN";
  f.failNextAudit();
  await assert.rejects(f.reconcile(), /injected audit failure/);
  const reservation = { ...f.state.account! };
  const uid = f.users.get(reservation.username)!.uid;
  f.user.username = "renamed";
  f.failNextAudit();
  await assert.rejects(f.reconcile(), /injected audit failure/);
  assert.deepEqual(
    { username: f.state.account!.username, nasUid: f.state.account!.nasUid },
    { username: reservation.username, nasUid: reservation.nasUid },
  );
  const renamed = nasUsername(f.config, f.user.id, f.user.username, reservation.username);
  assert.equal(f.users.has(reservation.username), false);
  assert.equal(f.users.get(renamed)!.expired, "normal");
  f.user.username = "renamed-again";
  f.user.nasTier = null;
  await f.reconcile();
  assert.equal(f.state.account!.username, renamed);
  assert.equal(f.state.account!.nasUid, uid);
  assert.equal(f.state.account!.status, "DISABLED");
  assert.equal(f.users.get(renamed)!.uid, uid);
  assert.equal(f.users.get(renamed)!.expired, "now");
  assert.equal(f.groups.get("administrators")!.has(renamed), false);
  assert.equal(f.calls.filter((call) => call.method === "create").length, 1);
});

test("failed reservation never reaches DSM and an uncreated reserved account can be revoked", async (t) => {
  const f = await fixture(t);
  f.setReservationFailure(true);
  await assert.rejects(f.reconcile(), /reservation failed/);
  assert.equal(f.state.account, null);
  assert.equal(f.calls.length, 0);
  f.setReservationFailure(false);
  // Simulate policy revocation between the committed reservation and the remote transaction.
  f.afterNextCommit(() => {
    f.user.nasTier = null;
  });
  await f.reconcile();
  assert.equal(f.state.account!.status, "DISABLED");
  assert.equal(f.state.account!.nasUid, null);
  assert.equal(f.users.size, 0);
  assert.equal(
    f.calls.some((call) => ["create", "set", "change"].includes(call.method)),
    false,
  );
});

test("unknown-UID reservation recovery rejects ambiguous, wrong-suffix and stale list identities", async (t) => {
  for (const fault of ["ambiguous", "wrong-suffix", "stale-uid", "stale-marker"] as const) {
    const f = await fixture(t);
    f.failNextAudit();
    await assert.rejects(f.reconcile(), /injected audit failure/);
    const reservation = { ...f.state.account! };
    const remote = f.users.get(reservation.username)!;
    f.users.delete(reservation.username);
    remote.name = nasUsername(f.config, f.user.id, "renamed", reservation.username);
    if (fault === "wrong-suffix")
      remote.name = `kw_renamed_${reservation.username.endsWith("00000000") ? "11111111" : "00000000"}`;
    f.users.set(remote.name, remote);
    if (fault === "ambiguous")
      f.users.set(`kw_duplicate_${reservation.username.slice(-8)}`, {
        ...remote,
        name: `kw_duplicate_${reservation.username.slice(-8)}`,
      });
    if (fault === "stale-uid" || fault === "stale-marker") {
      f.setListReply({ total: 1, users: [remote] });
      if (fault === "stale-uid") remote.uid++;
      else remote.description += " extra";
    }
    const calls = f.calls.length;
    const before = structuredClone([...f.users.entries()]);
    f.user.nasTier = null;
    await f.reconcile();
    assert.equal(f.state.account!.status, "ERROR", fault);
    assert.equal(f.state.account!.nasUid, null, fault);
    assert.equal(f.state.account!.username, reservation.username, fault);
    assert.deepEqual([...f.users.entries()], before, fault);
    assert.equal(
      f.calls.slice(calls).some((call) => ["create", "set", "change"].includes(call.method)),
      false,
      fault,
    );
  }
});
