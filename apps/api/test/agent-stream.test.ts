import assert from "node:assert/strict";
import { gatewayEnv } from "./gateway-env.ts";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { accessDigest } from "../src/features/app-routes/gateway-access.ts";
import { verifyConfig } from "../src/features/app-routes/gateway-config.ts";
import {
  generateIdentityKey,
  sealFingerprint,
  sealIdentityKey,
} from "../src/features/app-routes/gateway-identity.ts";
import { AckWriter, agentSays, type StreamAck } from "../src/features/gateway/agent-stream.ts";
import { registerGateway } from "../src/features/gateway/gateway.ts";
import { forgetIdentityKey } from "../src/features/gateway/identity-keys.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

const token = "test-only-agent-token".padEnd(40, "x");
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");

function harness() {
  forgetIdentityKey();
  const identity = generateIdentityKey();
  const keyRow = {
    kid: identity.publicJwk.kid,
    publicJwk: identity.publicJwk,
    sealed: sealIdentityKey(identity.privateDer, identity.publicJwk.kid, token),
    sealedFor: sealFingerprint(token),
    createdAt: new Date(Date.now() - 24 * 3600_000),
    retiredAt: null,
  };
  const state = {
    generation: 5n,
    versions: [{ version: 3, body: '{"format":2,"version":3}', signature: "config-signature" }],
    acks: [] as {
      agentId: string;
      appliedVersion: number | null;
      accessGeneration: bigint | null;
    }[],
    builds: 0,
    probes: [] as { id: string; seq: bigint }[],
  };
  const readers = {
    gatewayAuthState: { findUnique: async () => ({ id: 1, generation: state.generation }) },
    externalSession: { findMany: async () => [] },
    gatewaySession: {
      findMany: async () => {
        state.builds++;
        return [];
      },
    },
    accessToken: { findMany: async () => [] },
    appRoute: { findMany: async () => [] },
    user: { findMany: async () => [] },
    gatewayIdentityKey: {
      findMany: async () => [keyRow],
      findFirst: async () => keyRow,
      updateMany: async () => ({ count: 0 }),
    },
  };
  const db = {
    ...readers,
    $transaction: async (run: (tx: unknown) => unknown) => run(readers),
    gatewayConfigVersion: {
      findFirst: async () => state.versions.at(-1) ?? null,
      findUnique: async ({ where }: { where: { version: number } }) =>
        state.versions.find((row) => row.version === where.version) ?? null,
    },
    gatewayAgentReport: {
      upsert: async ({
        create,
      }: {
        create: { agentId: string; appliedVersion: number | null; accessGeneration: bigint | null };
      }) => {
        state.acks.push(create);
        return create;
      },
    },
    gatewayProbe: {
      findFirst: async () => state.probes.at(-1) ?? null,
      findMany: async ({ where }: { where: { seq: { gt: bigint } } }) =>
        state.probes
          .filter((probe) => probe.seq > where.seq.gt)
          .map((probe) => ({
            ...probe,
            scheme: "http",
            host: "10.20.0.5",
            port: 80,
            insecure: false,
            path: "/",
            websocket: false,
          })),
    },
  } as unknown as Db;
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    ...gatewayEnv,
    GATEWAY_AGENT_TOKEN: token,
    GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
  });
  const app = new OpenAPIHono();
  registerGateway(app, config, db);
  const stream = (query: string, signal?: AbortSignal) =>
    app.request(
      new Request(`http://local.test/api/v1/gateway-agent/stream?${query}`, {
        headers: { authorization: `Bearer ${token}` },
        ...(signal ? { signal } : {}),
      }),
    );
  const anonymous = () => app.request("/api/v1/gateway-agent/stream?agent=gw-1");
  return { state, stream, anonymous };
}

type Reply = {
  config?: { version: number };
  access?: { generation: number; digest: string; body: string; signature: string };
  probes?: { cursor: number };
};

test("the stream sends what the agent lacks at once and holds the rest until it changes", async () => {
  const { state, stream, anonymous } = harness();
  assert.equal((await anonymous()).status, 401);
  assert.equal(state.acks.length, 0, "no ack without the agent token");
  const first = await stream("agent=gw-1");
  assert.equal(first.status, 200);
  const all = (await first.json()) as Reply;
  assert.equal(all.config?.version, 3);
  assert.equal(all.access?.generation, 5);
  assert.ok(verifyConfig(all.access!.body, all.access!.signature, publicKey));
  const digest = all.access!.digest;
  assert.equal(accessDigest(JSON.parse(all.access!.body)), digest);
  assert.ok(JSON.parse(all.access!.body).identityKey, "the sealed identity key is included");

  // Up to date: held until the generation moves, then only the access state comes.
  const held = stream(`agent=gw-1&config=3&access=5&digest=${digest}`);
  await pause(300);
  state.generation = 6n;
  const moved = await held;
  assert.equal(moved.status, 200);
  const next = (await moved.json()) as Reply;
  assert.equal(next.config, undefined);
  assert.equal(next.access?.generation, 6);

  // Same generation, other content (a copy from elsewhere): replaced at once.
  const other = await stream(`agent=gw-1&config=3&access=6&digest=${"0".repeat(64)}`);
  assert.equal(other.status, 200);
  assert.equal(((await other.json()) as Reply).access?.generation, 6);

  // An older applied version gets the latest, unless the agent already refused it (`seen`).
  const behind = (await (
    await stream(`config=2&access=6&digest=${next.access!.digest}`)
  ).json()) as Reply;
  assert.equal(behind.config?.version, 3);
  assert.equal(behind.access, undefined);
  const controller = new AbortController();
  const refused = stream(
    `config=2&seen=3&access=6&digest=${next.access!.digest}`,
    controller.signal,
  );
  await pause(250);
  controller.abort();
  assert.equal((await refused).status, 204, "nothing new for this agent");

  // A published version wakes a waiting agent within the poll interval.
  const waiting = stream(`config=3&access=6&digest=${next.access!.digest}`);
  await pause(100);
  const started = Date.now();
  state.versions.push({ version: 4, body: '{"format":2,"version":4}', signature: "s4" });
  const published = (await (await waiting).json()) as Reply;
  assert.equal(published.config?.version, 4);
  assert.ok(Date.now() - started < 600, "woken within the watcher's poll");

  // Probes queued after the cursor ride on the same request.
  state.probes.push({ id: randomUUID(), seq: 9n });
  const probed = (await (
    await stream(`config=4&access=6&digest=${next.access!.digest}&probe=0`)
  ).json()) as Reply;
  assert.equal(probed.probes?.cursor, 9);
  assert.equal(probed.config, undefined);

  assert.equal((await stream("agent=not%20valid")).status, 400);
  assert.ok(state.builds <= 3, `one snapshot build per generation, saw ${state.builds}`);
});

test("acks ride on the stream query and are written at most once a second per agent", async () => {
  const { state, stream } = harness();
  const first = (await (await stream("agent=gw-1")).json()) as Reply;
  const digest = first.access!.digest;
  const controller = new AbortController();
  const requests = Array.from({ length: 5 }, (_, index) =>
    stream(`agent=gw-1&config=${index === 4 ? 3 : 2}&access=5&digest=${digest}`, controller.signal),
  );
  await pause(50);
  assert.equal(state.acks.length, 1, "only the first request's ack is written so far");
  assert.equal(state.acks[0]!.agentId, "gw-1");
  assert.equal(state.acks[0]!.appliedVersion, null);
  assert.equal(state.acks[0]!.accessGeneration, null);
  await pause(1_100);
  controller.abort();
  await Promise.all(requests);
  assert.equal(state.acks.length, 2, "the rest within the second become one trailing write");
  assert.equal(state.acks[1]!.appliedVersion, 3, "the newest ack wins");
  assert.equal(state.acks[1]!.accessGeneration, 5n);
});

test("the ack writer keeps agents apart and always writes the newest ack", async () => {
  let clock = 0;
  const written: [string, StreamAck][] = [];
  const writer = new AckWriter(
    async (agentId, ack) => {
      written.push([agentId, ack]);
    },
    40,
    () => clock,
  );
  const ack = (version: number) => ({ appliedVersion: version, accessGeneration: 1 });
  writer.record("a", ack(1));
  writer.record("b", ack(1));
  writer.record("a", ack(2));
  writer.record("a", ack(3));
  assert.deepEqual(written, [
    ["a", ack(1)],
    ["b", ack(1)],
  ]);
  clock = 40;
  await pause(60);
  assert.deepEqual(written.at(-1), ["a", ack(3)]);
  assert.equal(written.length, 3);
  clock = 200;
  writer.record("a", ack(4));
  assert.deepEqual(written.at(-1), ["a", ack(4)], "after the gap, written at once");
});

test("the stream query says the agent's release", () => {
  assert.deepEqual(agentSays("v0.1.85"), { agentVersion: "v0.1.85" });
  assert.deepEqual(agentSays(undefined), {});
  assert.deepEqual(agentSays("v 1"), {});
});
