import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import {
  canonicalJson,
  parseGatewayConfig,
  signConfig,
} from "../src/features/app-routes/gateway-config.ts";
import { routeRoutingHash } from "../src/features/app-routes/gateway-routing.ts";
import { digestHex } from "../src/features/app-routes/gateway-access.ts";

test(
  "live signed refresh, stale health/report and restart age use the real agent without external services",
  { timeout: 45_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "gateway-refresh-"));
    const keys = generateKeyPairSync("ed25519");
    const privateKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    let now = Date.now();
    const initial = now;
    const routeId = randomUUID(),
      ruleId = randomUUID(),
      userId = randomUUID();
    const body = canonicalJson({
      format: 2,
      version: 1,
      issuedAt: new Date(now).toISOString(),
      suffix: "apps.example.test",
      networks: ["10.20.0.0/16"],
      allowAnyUpstream: false,
      routes: [
        {
          id: routeId,
          host: "lab.apps.example.test",
          ingress: "INTERNAL",
          enabled: true,
          access: { mode: "SIGN_IN", members: true },
          sourceAllowlist: [],
          tokenHeader: null,
          upstream: { scheme: "http", host: "10.20.0.46", port: 5000, insecure: false },
          rules: [{ id: ruleId, prefix: "/public", methods: [], requirement: "PUBLIC" }],
        },
      ],
    });
    // What the agent's own Traefik router for the route would pass.
    const routingHash = routeRoutingHash(parseGatewayConfig(JSON.parse(body)).routes[0]!);
    const signedState = (generation = 5) => {
      const body = canonicalJson({
        format: 2,
        generation,
        issuedAt: new Date(now).toISOString(),
        users: [{ id: userId, username: "member", email: "test@example.test", roles: [] }],
        sessions: [
          {
            hash: digestHex("session"),
            user: userId,
            route: routeId,
            expiresAt: initial + 3_600_000,
          },
        ],
        tokens: [],
        routes: [{ id: routeId, roles: null }],
      });
      return { generation, body, signature: signConfig(body, privateKey) };
    };
    const config = { version: 1, body, signature: signConfig(body, privateKey) };
    // Parked stream requests, with whether the agent had the configuration applied.
    const pending: { response: ServerResponse; applied: boolean }[] = [];
    const after: string[] = [];
    const configAfter: (string | null)[] = [];
    const reports: { error: string | null; appliedVersion: number | null }[] = [];
    let offline = false;
    const token = "test-only-agent-token".padEnd(40, "x");
    const upstreamApi = createServer(async (request, response) => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end();
        return;
      }
      const url = new URL(request.url!, "http://local.test");
      if (url.pathname.endsWith("/stream")) {
        if (offline) {
          request.destroy();
          return;
        }
        // No `access`, or `renew=1` (a delta now), means "send a newly signed state" (the old
        // after=-1).
        after.push(
          url.searchParams.get("renew") === "1" ? "-1" : (url.searchParams.get("access") ?? "-1"),
        );
        configAfter.push(url.searchParams.get("config"));
        // Received already (`seen`), or applied: either way not sent again.
        const has = (name: string) => url.searchParams.get(name) === "1";
        pending.push({ response, applied: has("config") || has("seen") });
      } else if (url.pathname.endsWith("/report")) {
        let text = "";
        for await (const chunk of request) text += chunk;
        reports.push(JSON.parse(text));
        response.end("{}");
      } else response.writeHead(404).end();
    });
    upstreamApi.listen(0, "127.0.0.1");
    await once(upstreamApi, "listening");
    const address = upstreamApi.address();
    assert.ok(address && typeof address !== "string");
    const freePort = async () => {
      const server = createServer();
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      await new Promise<void>((resolve) => server.close(() => resolve()));
      return address.port;
    };
    const authPort = await freePort(),
      maintenancePort = await freePort();
    const clock = join(root, "clock");
    await writeFile(clock, String(now));
    let agent: ChildProcess | null = null;
    const stop = async () => {
      if (agent && agent.exitCode === null && agent.signalCode === null) {
        const exited = once(agent, "exit");
        agent.kill("SIGTERM");
        await exited;
      }
    };
    t.after(async () => {
      await stop();
      upstreamApi.closeAllConnections();
      await new Promise<void>((resolve) => upstreamApi.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    });
    const start = () => {
      agent = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import {readFileSync} from 'node:fs'; import {runAgent,agentSettingsSchema} from './apps/api/src/features/app-routes/gateway-agent.ts'; Date.now=()=>Number(readFileSync(process.env.TEST_CLOCK,'utf8')); await runAgent(agentSettingsSchema.parse(process.env));`,
        ],
        {
          env: {
            PATH: "/usr/bin:/bin",
            TEST_CLOCK: clock,
            KEYWAY_INTERNAL_URL: `http://127.0.0.1:${address.port}`,
            KEYWAY_PUBLIC_ORIGIN: "https://auth.example.test",
            GATEWAY_AGENT_TOKEN: token,
            GATEWAY_CONFIG_PUBLIC_KEY: publicKey,
            GATEWAY_DYNAMIC_FILE: join(root, "dynamic", "apps.yaml"),
            GATEWAY_STATE_DIR: join(root, "state"),
            GATEWAY_AUTH_PORT: String(authPort),
            GATEWAY_MAINTENANCE_PORT: String(maintenancePort),
            GATEWAY_TLS_PROBE: "127.0.0.1:1",
            GATEWAY_POLL_SECONDS: "5",
          },
          stdio: "ignore",
        },
      );
    };
    const until = async (check: () => Promise<boolean> | boolean) => {
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        if (await check()) return;
        await pause(20);
      }
      assert.fail("local agent check timed out");
    };
    const health = async () => {
      try {
        return (await fetch(`http://127.0.0.1:${authPort}/healthz`)).status;
      } catch {
        return 0;
      }
    };
    /** Answers the parked stream request; a 200 carries this access state (and the config). */
    const sendState = async (status: number, payload?: unknown) => {
      await until(() => pending.length > 0);
      const { response, applied } = pending.shift()!;
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(
          status === 200
            ? JSON.stringify({ access: payload, ...(applied ? {} : { config }) })
            : undefined,
        );
    };
    const check = async (rule: string) =>
      fetch(`http://127.0.0.1:${authPort}/check?route=${routeId}&r=${routingHash}`, {
        headers: {
          "x-forwarded-host": "lab.apps.example.test",
          "x-forwarded-uri": rule === "default" ? "/" : "/public",
          cookie: "__Host-keyway_gw=session",
        },
      });
    start();
    await sendState(200, signedState());
    await until(async () => (await health()) === 200);
    await until(async () => {
      try {
        return (await check("default")).status === 200;
      } catch {
        return false;
      }
    });
    await until(() => reports.at(-1)?.error === null);
    assert.equal(configAfter[0], null, "the first request has nothing applied yet");
    // Applied once Traefik's file holds it (the request right after may still say `seen`).
    await until(() => reports.at(-1)?.appliedVersion === 1);
    // A fresh state answered "unchanged" is kept, and the agent simply waits again.
    await sendState(204);
    await until(() => pending.length > 0);
    assert.equal(after.at(-1), "5", "unchanged replies do not trigger a full fetch while fresh");
    assert.equal(await health(), 200);
    const configFiles = [join(root, "dynamic/apps.yaml"), join(root, "state/last-good.json")];
    const snapshot = () =>
      Promise.all(
        configFiles.map(async (path) => {
          const info = await stat(path);
          return { body: await readFile(path, "utf8"), ino: info.ino, mtimeMs: info.mtimeMs };
        }),
      );
    const beforeOutage = await snapshot();
    offline = true;
    // The parked request ends with the connection.
    for (const parked of pending.splice(0)) parked.response.destroy();
    // A rolling API restart is brief: heartbeats stay clean through the grace period…
    const outageStart = reports.length;
    await until(() => reports.length >= outageStart + 1);
    await until(() => reports.length >= outageStart + 2);
    assert.equal(reports.at(-1)?.error, null, "a brief outage is not reported");
    // …and an outage that outlasts it is reported.
    now += 90_000;
    await writeFile(clock, String(now));
    await until(() => reports.at(-1)?.error?.includes("api: unreachable") === true);
    assert.equal(reports.at(-1)?.appliedVersion, 1);
    const failedReportCount = reports.length;
    offline = false;
    // The API is back: the next long poll is answered "unchanged".
    await sendState(204);
    await until(() => reports.length > failedReportCount && reports.at(-1)?.error === null);
    assert.equal(reports.at(-1)?.appliedVersion, 1, "same verified version recovers the report");
    assert.deepEqual(
      await snapshot(),
      beforeOutage,
      "recovery does not rewrite config or signed cache",
    );
    now = initial + 299_999;
    await writeFile(clock, String(now));
    assert.equal((await check("default")).status, 200);
    now++;
    await writeFile(clock, String(now));
    assert.equal(await health(), 503);
    assert.equal((await check("default")).status, 503);
    assert.equal((await check(ruleId)).status, 200, "the public path rule needs no access state");
    await until(() =>
      reports.some((report) => report.error?.includes("access_state_stale") === true),
    );
    for (const status of [204, 304, 401]) {
      await sendState(status);
      await until(() => pending.length > 0);
      assert.equal(after.at(-1), "-1", "empty replies require a full signed proof");
      assert.equal(await health(), 503, "empty replies cannot reset age");
    }
    await sendState(200, {});
    await until(() => pending.length > 0);
    assert.equal(await health(), 503, "malformed envelope cannot reset age");
    await sendState(200, signedState(4));
    await until(() => pending.length > 0);
    assert.equal(await health(), 503, "older generation cannot reset age");
    await sendState(200, signedState());
    await until(async () => (await health()) === 200);
    assert.equal(
      (await check("default")).status,
      200,
      "same generation, fresh signed timestamp recovers",
    );
    await until(() => reports.at(-1)?.error === null);
    await until(
      async () =>
        JSON.parse(
          (JSON.parse(await readFile(join(root, "state/access.json"), "utf8")) as { body: string })
            .body,
        ).issuedAt === new Date(now).toISOString(),
    );
    now += 300_000;
    await writeFile(clock, String(now));
    await stop();
    pending.length = 0;
    start();
    await until(() => pending.length > 0);
    await until(async () => (await health()) === 503);
    assert.equal(
      (await check("default")).status,
      503,
      "restart retains age from persisted signed state",
    );
    assert.equal((await check(ruleId)).status, 200);
  },
);
