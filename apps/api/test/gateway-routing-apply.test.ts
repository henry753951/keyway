import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { canonicalJson, signConfig } from "../src/features/app-routes/gateway-config.ts";
import { routeRoutingHash } from "../src/features/app-routes/gateway-routing.ts";

/**
 * The real agent with a fake Keyway: while Traefik's file cannot be written, the new version is
 * not reported as applied, its routes are reported as `routing_not_applied`, and a router made
 * for other routing is refused by the access check.
 */
test(
  "a version counts as applied only once Traefik's file routes it",
  { timeout: 40_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "gateway-routing-"));
    const keys = generateKeyPairSync("ed25519");
    const privateKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const token = "test-only-agent-token".padEnd(40, "x");
    const routeId = randomUUID();
    const route = {
      id: routeId,
      host: "lab.apps.example.test",
      ingress: "INTERNAL" as const,
      enabled: true,
      upstream: {
        scheme: "http" as const,
        host: "10.20.0.46",
        port: 5000,
        insecure: false,
      },
      sourceAllowlist: [],
      tokenHeader: null,
      access: { mode: "PUBLIC" as const, members: true },
      rules: [],
    };
    const now = new Date().toISOString();
    const configBody = canonicalJson({
      format: 2,
      version: 1,
      issuedAt: now,
      suffix: "apps.example.test",
      networks: ["10.20.0.0/16"],
      allowAnyUpstream: false,
      routes: [route],
    });
    const stateBody = canonicalJson({
      format: 2,
      generation: 1,
      issuedAt: now,
      users: [],
      sessions: [],
      tokens: [],
      routes: [{ id: routeId, roles: null }],
    });
    const reports: {
      appliedVersion: number | null;
      error: string | null;
      routeErrors: unknown[];
    }[] = [];
    const queries: URLSearchParams[] = [];
    const upstreamApi = createServer(async (request, response) => {
      const url = new URL(request.url!, "http://local.test");
      if (url.pathname.endsWith("/stream")) {
        queries.push(url.searchParams);
        if (url.searchParams.get("seen") === "1" || url.searchParams.get("config") === "1") {
          await pause(300);
          response.writeHead(204).end();
          return;
        }
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({
            config: { version: 1, body: configBody, signature: signConfig(configBody, privateKey) },
            access: {
              generation: 1,
              body: stateBody,
              signature: signConfig(stateBody, privateKey),
            },
          }),
        );
      } else if (url.pathname.endsWith("/report")) {
        let text = "";
        for await (const chunk of request) text += chunk;
        reports.push(JSON.parse(text));
        response.end("{}");
      } else response.writeHead(404).end();
    });
    upstreamApi.listen(0, "127.0.0.1");
    await once(upstreamApi, "listening");
    const port = (upstreamApi.address() as { port: number }).port;
    const freePort = async () => {
      const server = createServer().listen(0, "127.0.0.1");
      await once(server, "listening");
      const value = (server.address() as { port: number }).port;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      return value;
    };
    const authPort = await freePort();
    // A plain file where the dynamic directory should be: every write fails.
    const blocker = join(root, "dynamic");
    await writeFile(blocker, "not a directory");
    let agent: ChildProcess | null = null;
    t.after(async () => {
      if (agent && agent.exitCode === null) {
        const exited = once(agent, "exit");
        agent.kill("SIGTERM");
        await exited;
      }
      upstreamApi.closeAllConnections();
      await new Promise<void>((resolve) => upstreamApi.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    });
    agent = spawn(process.execPath, ["apps/api/src/features/app-routes/gateway-agent.ts"], {
      env: {
        PATH: "/usr/bin:/bin",
        KEYWAY_INTERNAL_URL: `http://127.0.0.1:${port}`,
        KEYWAY_PUBLIC_ORIGIN: "https://auth.example.test",
        GATEWAY_AGENT_TOKEN: token,
        GATEWAY_CONFIG_PUBLIC_KEY: publicKey,
        GATEWAY_DYNAMIC_FILE: join(blocker, "apps.yaml"),
        GATEWAY_STATE_DIR: join(root, "state"),
        GATEWAY_AUTH_PORT: String(authPort),
        GATEWAY_MAINTENANCE_PORT: String(await freePort()),
        GATEWAY_TLS_PROBE: "127.0.0.1:1",
        GATEWAY_POLL_SECONDS: "5",
        GATEWAY_AGENT_ID: "gw-routing",
      },
      stdio: "ignore",
    });
    const until = async (what: string, check: () => boolean | Promise<boolean>) => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        if (
          await Promise.resolve()
            .then(check)
            .catch(() => false)
        )
          return;
        await pause(50);
      }
      assert.fail(`timed out: ${what}`);
    };
    const check = (hash: string) =>
      fetch(`http://127.0.0.1:${authPort}/check?route=${routeId}&r=${hash}`, {
        headers: { "x-forwarded-host": route.host, "x-forwarded-uri": "/" },
      }).then((reply) => reply.status);

    await until("a report naming the unrouted route", () =>
      reports.some(
        (report) =>
          report.appliedVersion === null &&
          report.error?.includes("traefik_file_write_failed") === true &&
          JSON.stringify(report.routeErrors) ===
            JSON.stringify([{ routeId, code: "routing_not_applied" }]),
      ),
    );
    assert.ok(
      queries.some((query) => query.get("seen") === "1" && !query.has("config")),
      "the stream acks no applied version, and asks not to be sent v1 again",
    );
    assert.equal(await check(routeRoutingHash(route)), 200, "the policy itself is in place");
    assert.equal(await check("0".repeat(32)), 503, "a router for other routing is refused");

    // The disk recovers: the retried write lands, and the version is applied.
    await rm(blocker);
    await until("the file", async () =>
      (await readFile(join(blocker, "apps.yaml"), "utf8")).includes(`r=${routeRoutingHash(route)}`),
    );
    await until("a clean report of v1", () =>
      reports.some(
        (report) =>
          report.appliedVersion === 1 && report.error === null && report.routeErrors.length === 0,
      ),
    );
    await until("the stream to ack v1 as applied", () =>
      queries.some((query) => query.get("config") === "1"),
    );
  },
);
