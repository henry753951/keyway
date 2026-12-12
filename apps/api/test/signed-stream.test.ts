import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { accessDigest } from "../src/features/app-routes/gateway-access.ts";
import { signConfig, verifyConfig } from "../src/features/app-routes/gateway-config.ts";
import {
  accessContent,
  pruneExpiredGatewaySessions,
  readAccessContent,
} from "../src/features/gateway/access-state.ts";
import { contentDigest, SignedStream } from "../src/features/gateway/signed-stream.ts";
import type { Db } from "../src/lib/db.ts";

const keys = generateKeyPairSync("ed25519");
const privateKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");

const [userA, userB, routeA, routeB, tokenA, tokenB] = Array.from({ length: 6 }, () =>
  randomUUID(),
);
const rows = () => ({
  sessions: [
    {
      tokenHash: "b".repeat(64),
      userId: userB!,
      routeId: routeA!,
      expiresAt: new Date(1_000),
      session: { expiresAt: new Date(2_000) },
    },
    {
      tokenHash: "a".repeat(64),
      userId: userA!,
      routeId: routeB!,
      // Long expired: still in the state until housekeeping removes it.
      expiresAt: new Date(9_000),
      session: { expiresAt: new Date(5_000) },
    },
  ],
  tokens: [
    {
      id: tokenB!,
      tokenHash: "d".repeat(64),
      ownerId: null,
      rateLimit: null,
      expiresAt: new Date(3_000),
      routes: [{ routeId: routeB! }, { routeId: routeA! }],
    },
    {
      id: tokenA!,
      tokenHash: "c".repeat(64),
      ownerId: userA!,
      rateLimit: 5,
      expiresAt: null,
      routes: [{ routeId: routeA! }],
    },
  ],
  routes: [
    {
      id: routeB!,
      memberRolesOnly: true,
      application: { roles: [{ role: { key: "z" } }, { role: { key: "member" } }] },
    },
    {
      id: routeA!,
      memberRolesOnly: false,
      application: { roles: [{ role: { key: "admin" } }] },
    },
  ],
  users: [
    {
      id: userB!,
      username: "b",
      email: "b@example.test",
      displayName: "B",
      roles: [{ role: { key: "member" } }, { role: { key: "admin" } }],
    },
    { id: userA!, username: "a", email: "a@example.test", displayName: "A", roles: [] },
  ],
});
const shuffled = () => {
  const value = rows();
  for (const list of Object.values(value)) (list as unknown[]).reverse();
  value.tokens[1]!.routes.reverse();
  value.users[0]!.roles.reverse();
  value.routes[0]!.application.roles.reverse();
  return value;
};

test("a generation's snapshot is the same bytes whatever the row order or the time of the build", async () => {
  const key = { kid: "k".repeat(43), sealed: "sealed" };
  const first = accessContent(7, rows(), key);
  const second = accessContent(7, shuffled(), key);
  assert.equal(contentDigest(first), contentDigest(second));
  assert.deepEqual(
    first.sessions.map((row) => row.hash),
    ["a".repeat(64), "b".repeat(64)],
  );
  assert.deepEqual(first.routes.find((route) => route.id === routeB)?.roles, ["member", "z"]);
  assert.equal(first.sessions[0]!.expiresAt, 5_000, "the earlier of the two expiries");
  assert.equal("issuedAt" in first, false, "no clock in the content");
  // Built from a database at two different times: identical.
  const tables = rows();
  const isolation: unknown[] = [];
  const reader = {
    gatewayAuthState: { findUnique: async () => ({ id: 1, generation: 7n }) },
    gatewaySession: { findMany: async () => tables.sessions },
    externalSession: { findMany: async () => [] },
    accessToken: { findMany: async () => tables.tokens },
    appRoute: { findMany: async () => tables.routes },
    user: { findMany: async () => tables.users },
    gatewayIdentityKey: { findFirst: async () => ({ ...key, extra: "ignored" }) },
  };
  const db = {
    ...reader,
    $transaction: async (run: (tx: unknown) => unknown, options: unknown) => {
      isolation.push(options);
      return run(reader);
    },
  } as unknown as Db;
  const early = await readAccessContent(db, { fingerprint: "f" });
  await pause(5);
  const late = await readAccessContent(db, { fingerprint: "f" });
  assert.equal(contentDigest(early), contentDigest(late));
  assert.equal(contentDigest(early), contentDigest(first));
  assert.deepEqual(isolation, [
    { isolationLevel: "RepeatableRead" },
    { isolationLevel: "RepeatableRead" },
  ]);
  // Without a key sealed for this agent: names, but no key.
  const keyless = accessContent(7, rows(), null);
  assert.equal(keyless.identityKey, undefined);
  assert.ok(keyless.users[0]!.name);
});

test("a signed snapshot verifies, and the agent derives the same digest from its body", async () => {
  let generation = 3;
  let now = Date.parse("2026-11-29T00:00:00Z");
  const stream = new SignedStream({
    readGeneration: async () => generation,
    project: async () => accessContent(generation, rows(), null),
    sign: (body) => signConfig(body, privateKey),
    now: () => now,
    reuseMs: 10_000,
    keep: 2,
  });
  const signed = await stream.signed(3);
  assert.ok(verifyConfig(signed.body, signed.signature, publicKey));
  const parsed = JSON.parse(signed.body) as Record<string, unknown>;
  assert.equal(parsed.issuedAt, new Date(now).toISOString());
  assert.equal(accessDigest(parsed), signed.digest, "Keyway and agent agree on the digest");
  // Reused within the window, re-signed after it (a renewal proves freshness).
  now += 5_000;
  assert.equal((await stream.signed(3)).body, signed.body);
  now += 6_000;
  const renewed = await stream.signed(3);
  assert.notEqual(renewed.body, signed.body);
  assert.equal(renewed.digest, signed.digest, "same content, same digest");
  assert.equal(stream.builds, 1, "built once for the generation");
  // The cache keeps the newest generations for diffing.
  for (const next of [4, 5]) {
    generation = next;
    await stream.signed(next);
  }
  assert.equal(stream.recent(3), undefined);
  assert.equal(stream.recent(4)?.generation, 4);
  assert.equal(stream.recent(5)?.generation, 5);
});

test("concurrent waiters share one build per generation", async () => {
  let generation = 10;
  let builds = 0;
  const stream = new SignedStream({
    readGeneration: async () => generation,
    project: async () => {
      builds++;
      await pause(20);
      return { generation, value: `content ${generation}` };
    },
    sign: () => "signature",
    pollMs: 10,
  });
  const many = await Promise.all(Array.from({ length: 50 }, () => stream.snapshot(10)));
  assert.equal(builds, 1);
  assert.ok(many.every((item) => item.digest === many[0]!.digest));
  const waiting = Array.from({ length: 20 }, () => stream.wait(10, 2_000));
  await pause(30);
  generation = 11;
  assert.deepEqual(await Promise.all(waiting), Array(20).fill(11));
  const after = await Promise.all(Array.from({ length: 20 }, () => stream.signed(11)));
  assert.equal(builds, 2);
  assert.ok(after.every((item) => item.generation === 11));
});

test("housekeeping deletes expired gateway sessions only when there are any", async () => {
  const calls: string[] = [];
  let expired = true;
  const db = {
    gatewaySession: {
      findFirst: async ({ where }: { where: unknown }) => {
        calls.push(`find ${JSON.stringify(where)}`);
        return expired ? { id: "x" } : null;
      },
      deleteMany: async () => {
        calls.push("delete");
        return { count: 2 };
      },
    },
  } as unknown as Db;
  const now = new Date("2026-11-29T00:00:00Z");
  assert.equal(await pruneExpiredGatewaySessions(db, now), 2);
  assert.match(calls[0]!, /"session":\{"expiresAt":\{"lte"/);
  expired = false;
  calls.length = 0;
  // An empty DELETE would still bump the generation (statement trigger): none is issued.
  assert.equal(await pruneExpiredGatewaySessions(db, now), 0);
  assert.deepEqual(
    calls.map((call) => call.split(" ")[0]),
    ["find"],
  );
});
