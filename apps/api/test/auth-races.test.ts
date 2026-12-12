import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest } from "../src/lib/security.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Prisma-like filter matching for the handful of operators these routes use. */
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Where[]).some((part) => matches(row, part));
    const value = row[key];
    if (condition !== null && typeof condition === "object" && !(condition instanceof Date)) {
      const ops = condition as Record<string, unknown>;
      if ("gt" in ops && !((value as number | Date) > (ops.gt as number | Date))) return false;
      if ("lt" in ops && !((value as number | Date) < (ops.lt as number | Date))) return false;
      if ("not" in ops && value === ops.not) return false;
      return true;
    }
    if (condition instanceof Date) return value instanceof Date && +value === +condition;
    return (value ?? null) === condition;
  });
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * An in-memory stand-in for the models these flows touch. Row locks taken with
 * `SELECT … FROM "User" … FOR UPDATE/SHARE` are held until the transaction ends, so tests
 * can show which requests serialize; every operation yields so requests interleave.
 */
function fakeDb() {
  const users = new Map<string, Row>();
  const emailChallenges: Row[] = [];
  const auditEvents: Row[] = [];
  const mfaChallenges: Row[] = [];
  const sessions: Row[] = [];
  const log: string[] = [];
  let recoveryAttempts = 0;
  const locks = new Map<string, { owner: object; waiting: Array<() => void> }>();

  async function lock(owner: object, id: string) {
    for (;;) {
      const held = locks.get(id);
      if (!held) {
        locks.set(id, { owner, waiting: [] });
        return;
      }
      if (held.owner === owner) return;
      await new Promise<void>((resolve) => held.waiting.push(resolve));
    }
  }
  function unlockAll(owner: object) {
    for (const [id, held] of locks)
      if (held.owner === owner) {
        locks.delete(id);
        for (const wake of held.waiting) wake();
      }
  }

  const where = (args: { where?: Where } | undefined) => args?.where ?? {};
  const models = {
    user: {
      async findFirst(args: { where: Where }) {
        await tick();
        return [...users.values()].find((user) => matches(user, args.where)) ?? null;
      },
      async findUnique(args: { where: { id: string } }) {
        await tick();
        return users.get(args.where.id) ?? null;
      },
      async findUniqueOrThrow(args: { where: { id: string } }) {
        await tick();
        const user = users.get(args.where.id);
        if (!user) throw new Error("not found");
        return user;
      },
      async update(args: { where: Where & { id: string }; data: Row }) {
        await tick();
        log.push("user.update");
        const user = users.get(args.where.id);
        if (!user || !matches(user, args.where)) throw new Error("not found");
        Object.assign(user, args.data);
        return { ...user, roles: [] };
      },
    },
    emailChallenge: {
      async findFirst(args: { where: Where }) {
        await tick();
        return (
          emailChallenges
            .filter((row) => matches(row, args.where))
            .sort((a, b) => +(b.createdAt as Date) - +(a.createdAt as Date))[0] ?? null
        );
      },
      async count(args: { where: Where }) {
        await tick();
        return emailChallenges.filter((row) => matches(row, args.where)).length;
      },
      async create(args: { data: Row }) {
        await tick();
        const row = { attempts: 0, consumedAt: null, createdAt: new Date(), ...args.data };
        emailChallenges.push(row);
        return row;
      },
      async updateMany(args: { where: Where; data: Row }) {
        await tick();
        log.push("emailChallenge.updateMany");
        const rows = emailChallenges.filter((row) => matches(row, args.where));
        for (const row of rows)
          for (const [key, value] of Object.entries(args.data))
            row[key] =
              value && typeof value === "object" && "increment" in value
                ? (row[key] as number) + (value.increment as number)
                : value;
        return { count: rows.length };
      },
    },
    auditEvent: {
      async count(args: { where: Where }) {
        await tick();
        return auditEvents.filter((row) => matches(row, args.where)).length;
      },
      async create(args: { data: Row }) {
        await tick();
        auditEvents.push({ createdAt: new Date(), ...args.data });
        return {};
      },
    },
    session: {
      async findUnique(args: { where: { tokenHash: string } }) {
        await tick();
        const session = sessions.find((row) => row.tokenHash === args.where.tokenHash);
        if (!session) return null;
        return { ...session, user: { ...users.get(session.userId as string), roles: [] } };
      },
      async updateMany(args: { where: Where; data: Row }) {
        await tick();
        log.push("session.updateMany");
        const { user: _user, id, ...rest } = args.where;
        const rows = sessions.filter(
          (row) =>
            matches(row, rest) &&
            (id === undefined ||
              (typeof id === "object" && id !== null ? row.id !== (id as Row).not : row.id === id)),
        );
        for (const row of rows) Object.assign(row, args.data);
        return { count: rows.length };
      },
    },
    totpCredential: {
      async findUnique() {
        await tick();
        return { confirmedAt: new Date(), secretCiphertext: "x", lastUsedStep: null };
      },
    },
    recoveryCode: {
      async updateMany() {
        await tick();
        recoveryAttempts++;
        return { count: 0 };
      },
    },
    mfaChallenge: {
      async deleteMany(args: { where: Where }) {
        await tick();
        log.push("mfaChallenge.deleteMany");
        const before = mfaChallenges.length;
        for (let index = mfaChallenges.length - 1; index >= 0; index--)
          if (matches(mfaChallenges[index] as Row, where(args))) mfaChallenges.splice(index, 1);
        return { count: before - mfaChallenges.length };
      },
    },
    emailChange: {
      async updateMany(args: { where: Where }) {
        await tick();
        return { count: args.where.id ? 1 : 0 };
      },
    },
  };

  const rateLimits = fakeRateLimitBuckets();
  function client(owner: object) {
    return {
      ...models,
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        const limited = rateLimits(strings, ...values);
        if (limited) return limited;
        const sql = strings.join("?");
        if (/FROM "User"/.test(sql) && /FOR (UPDATE|SHARE)/.test(sql)) {
          const id = values[0] as string;
          log.push(`lock user ${/FOR SHARE/.test(sql) ? "share" : "update"}`);
          await lock(owner, id);
          await tick();
          const user = users.get(id);
          return user ? [user] : [];
        }
        return [];
      },
    };
  }

  const db = {
    ...client({}),
    async $transaction(work: unknown) {
      if (Array.isArray(work)) return Promise.all(work);
      const owner = {};
      try {
        return await (work as (tx: unknown) => Promise<unknown>)(client(owner));
      } finally {
        unlockAll(owner);
      }
    },
  };
  return {
    db: db as unknown as Db,
    users,
    emailChallenges,
    auditEvents,
    mfaChallenges,
    sessions,
    log,
    lock,
    unlockAll,
    recoveryAttempts: () => recoveryAttempts,
  };
}

const config = readConfig({
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "x".repeat(32),
});

function seedUser(fake: ReturnType<typeof fakeDb>, status = "ACTIVE") {
  const id = randomUUID();
  const user = {
    id,
    username: `user-${id.slice(0, 8)}`,
    email: `${id.slice(0, 8)}@keyway.test`,
    displayName: "Test",
    status,
    activatedAt: new Date(),
    emailVerifiedAt: null,
    mfaRecoveryRequired: false,
  };
  fake.users.set(id, user);
  return user;
}

function signedInSession(fake: ReturnType<typeof fakeDb>, userId: string) {
  const token = randomUUID();
  fake.sessions.push({
    id: randomUUID(),
    userId,
    tokenHash: sessionDigest(token),
    authMethod: "INVITE",
    verifiedAt: new Date(Date.now() - 3_600_000),
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    recoveryOnly: false,
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

test("parallel wrong authenticator / recovery codes cannot exceed five per window", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const cookie = signedInSession(fake, user.id);
  const app = createApp({ config, db: fake.db });
  const responses = await Promise.all(
    Array.from({ length: 30 }, () =>
      app.request("/api/v1/me/reauth/mfa/verify", {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, cookie, "content-type": "application/json" },
        body: JSON.stringify({ recoveryCode: "wrong-code-1" }),
      }),
    ),
  );
  const statuses = responses.map((response) => response.status);
  assert.equal(fake.recoveryAttempts(), 5, "only five attempts reach the factor check");
  assert.equal(statuses.filter((status) => status === 400).length, 5);
  assert.equal(statuses.filter((status) => status === 429).length, 25);
  assert.equal(
    fake.auditEvents.filter((row) => row.action === "auth.reauth" && row.outcome === "failure")
      .length,
    5,
    "each failure is recorded in the attempt's own committed transaction",
  );
});
