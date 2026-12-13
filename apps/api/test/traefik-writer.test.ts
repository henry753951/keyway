import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import { serializeTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { TraefikWriter } from "../src/features/app-routes/traefik-writer.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";

/** The route's upstream. */
const addressOf = (route: { upstream: GatewayRoute["upstream"] }) => route.upstream;

const config: GatewayConfig = {
  format: 2,
  version: 1,
  issuedAt: "2026-11-29T00:00:00.000Z",
  suffix: "apps.example.test",
  networks: ["10.20.0.0/16"],
  allowAnyUpstream: false,
  routes: [
    {
      id: randomUUID(),
      host: "lab.apps.example.test",
      ingress: "INTERNAL",
      enabled: true,
      upstream: { scheme: "http", host: "10.20.0.5", port: 80, insecure: false },
      sourceAllowlist: [],
      tokenHeader: null,
      access: { mode: "SIGN_IN", members: true },
      rules: [],
    },
  ],
};
const render = (projection: ReturnType<typeof routingProjection>) =>
  serializeTraefik(projection, { authUrl: "http://127.0.0.1:8082", certResolver: "le" });

test("removing the last route omits empty maps from the Traefik file", async () => {
  const h = await harness();
  try {
    h.writer.update(routingProjection(config));
    await h.writer.flush();
    assert.equal(Object.keys(JSON.parse(await readFile(h.path, "utf8")).http.routers).length, 2);
    h.writer.update(routingProjection({ ...config, routes: [] }));
    await h.writer.flush();
    const { http } = JSON.parse(await readFile(h.path, "utf8"));
    assert.equal(http.routers, undefined);
    assert.equal(http.middlewares, undefined);
    assert.deepEqual(Object.keys(http.services), ["gateway-auth"]);
  } finally {
    await h.done();
  }
});

async function harness(coalesceMs = 30) {
  const root = await mkdtemp(join(tmpdir(), "traefik-writer-"));
  const path = join(root, "apps.yaml");
  const writes: string[] = [];
  let failing = false;
  const writer = new TraefikWriter({
    path,
    render,
    coalesceMs,
    write: async (target, contents) => {
      if (failing) throw new Error("disk full");
      writes.push(contents);
      await writeFile(target, contents);
    },
  });
  return {
    writer,
    writes,
    path,
    fail: (value: boolean) => (failing = value),
    done: () => rm(root, { recursive: true, force: true }),
  };
}

test("policy edits never rewrite the Traefik file; routing edits do, coalesced", async () => {
  const h = await harness();
  try {
    h.writer.update(routingProjection(config));
    await h.writer.flush();
    assert.equal(h.writes.length, 1);
    // Policy-plane edits: same projection, no write and no timer.
    for (const edit of [
      (draft: GatewayConfig) => (draft.routes[0]!.enabled = false),
      (draft: GatewayConfig) => (draft.routes[0]!.access.mode = "PUBLIC"),
      (draft: GatewayConfig) => (draft.version = 9),
    ]) {
      const draft = structuredClone(config);
      edit(draft);
      h.writer.update(routingProjection(draft));
    }
    await pause(60);
    assert.equal(h.writes.length, 1, "no rewrite for policy");
    // Three routing edits inside the window: one write, of the newest.
    const ports = [81, 82, 83];
    for (const port of ports) {
      const draft = structuredClone(config);
      addressOf(draft.routes[0]!).port = port;
      h.writer.update(routingProjection(draft));
      await pause(5);
    }
    await pause(80);
    assert.equal(h.writes.length, 2, "one write for a burst");
    assert.match(h.writes[1]!, /10\.20\.0\.5:83/);
    assert.equal(h.writer.writes, 2);
    // Back and forth within one window ends where it started: nothing to write.
    const away = structuredClone(config);
    addressOf(away.routes[0]!).port = 84;
    h.writer.update(routingProjection(away));
    const back = structuredClone(config);
    addressOf(back.routes[0]!).port = 83;
    h.writer.update(routingProjection(back));
    await pause(80);
    assert.equal(h.writes.length, 2);
  } finally {
    await h.done();
  }
});

test("a restarted agent finding the same file leaves it alone; a failed write is retried", async () => {
  const h = await harness();
  try {
    await writeFile(h.path, render(routingProjection(config)));
    h.writer.update(routingProjection(config));
    await h.writer.flush();
    assert.equal(h.writes.length, 0, "the file already holds this projection");
    assert.notEqual(h.writer.written, null);
    h.fail(true);
    const draft = structuredClone(config);
    draft.routes[0]!.sourceAllowlist = ["203.0.113.7/32"];
    h.writer.update(routingProjection(draft));
    await h.writer.flush();
    assert.equal(h.writer.lastError, "traefik_file_write_failed");
    h.fail(false);
    await pause(80);
    await h.writer.flush();
    assert.equal(h.writer.lastError, null);
    assert.match(await readFile(h.path, "utf8"), /203\.0\.113\.7/);
  } finally {
    await h.done();
  }
});

test("a change back during a write is still written", async () => {
  const root = await mkdtemp(join(tmpdir(), "traefik-writer-race-"));
  const path = join(root, "apps.yaml");
  let slow = false;
  const writer = new TraefikWriter({
    path,
    render,
    coalesceMs: 5,
    write: async (target, contents) => {
      if (slow) await pause(100);
      await writeFile(target, contents);
    },
  });
  try {
    const a = routingProjection(config);
    const draft = structuredClone(config);
    addressOf(draft.routes[0]!).port = 99;
    const b = routingProjection(draft);
    writer.update(a);
    await writer.flush();
    slow = true;
    writer.update(b);
    await pause(30); // b is being written now
    assert.equal(writer.holds(a), false);
    writer.update(a); // and the routes go back before that write ends
    await pause(200);
    await writer.flush();
    assert.equal(await readFile(path, "utf8"), render(a), "the file ends where the routes are");
    assert.ok(writer.holds(a));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
