import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { probeInputSchema } from "../src/features/app-routes/contracts.ts";
import { probeLocally } from "../src/features/app-routes/agent-probe.ts";
import {
  probeBatchSchema,
  probeReportSchema,
  runProbe,
  type ProbeJob,
} from "../src/features/app-routes/probe-check.ts";
import { PROBE_DEADLINE_MS, PROBE_TTL_MS, probeStatus } from "../src/features/app-routes/probe.ts";

const fast = { tcpMs: 1000, httpMs: 1500, websocketMs: 1500 };

const job = (port: number, extra: Partial<ProbeJob> = {}): ProbeJob => ({
  id: randomUUID(),
  seq: 1,
  scheme: "http",
  host: "127.0.0.1",
  port,
  insecure: false,
  path: "/",
  websocket: false,
  ...extra,
});

async function listen(server: Server | ReturnType<typeof createTcpServer>) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}
const close = (server: {
  close: (done: () => void) => unknown;
  closeAllConnections?: () => void;
}) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });

test("a GET reports the status, never follows a redirect and sends no credentials", async () => {
  const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url ?? "", headers: request.headers });
    if (request.url === "/start") {
      response.writeHead(302, { location: "/followed", "set-cookie": "a=b" });
      response.end("x".repeat(64 * 1024));
    } else response.end("followed");
  });
  const port = await listen(server);
  try {
    const result = await runProbe(job(port, { path: "/start" }), fast);
    assert.equal(result.tcp, "ok");
    assert.deepEqual(result.http, { status: 302 });
    assert.equal(result.tls, null);
    assert.equal(result.websocket, null);
    assert.ok(Number.isInteger(result.latencyMs));
    assert.deepEqual(
      seen.map((entry) => entry.url),
      ["/start"],
      "the redirect is reported, not followed",
    );
    const headers = Object.keys(seen[0]!.headers).sort();
    assert.deepEqual(headers, ["accept", "connection", "host", "user-agent"]);
    assert.equal(seen[0]!.headers.host, `127.0.0.1:${port}`);
  } finally {
    await close(server);
  }
});

test("closed ports, silent servers and unroutable hosts give fixed codes within the timeouts", async () => {
  const unused = createTcpServer();
  const freePort = await listen(unused);
  await close(unused);
  assert.deepEqual(await runProbe(job(freePort, { websocket: true }), fast), {
    tcp: "refused",
    http: null,
    tls: null,
    websocket: "not_tested",
    latencyMs: null,
  });

  // Accepts the connection, never answers: TCP ok, no HTTP status.
  // Reads (so it sees the probe hang up) but never writes.
  const silent = createTcpServer((socket) => socket.resume());
  const silentPort = await listen(silent);
  try {
    const started = Date.now();
    const result = await runProbe(job(silentPort), fast);
    assert.equal(result.tcp, "ok");
    assert.equal(result.http, null);
    assert.ok(Date.now() - started < fast.tcpMs + fast.httpMs + 500);
  } finally {
    await close(silent);
  }

  const started = Date.now();
  const blackhole = await runProbe(job(80, { host: "192.0.2.1" }), { ...fast, tcpMs: 300 });
  assert.ok(["timeout", "unreachable"].includes(blackhole.tcp), blackhole.tcp);
  assert.ok(Date.now() - started < 1500);
});

test("the WebSocket check expects 101 with a valid accept header", async () => {
  const server = createServer((_request, response) => response.end("plain"));
  server.on("upgrade", (request, socket) => {
    const key = String(request.headers["sec-websocket-key"]);
    const accept =
      request.url === "/bad-accept"
        ? "wrong"
        : createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    if (request.url === "/no-upgrade") {
      socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    socket.end(
      `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`,
    );
  });
  const port = await listen(server);
  try {
    const ok = await runProbe(job(port, { path: "/ws", websocket: true }), fast);
    assert.equal(ok.websocket, "ok");
    assert.deepEqual(ok.http, { status: 200 });
    for (const path of ["/bad-accept", "/no-upgrade"])
      assert.equal(
        (await runProbe(job(port, { path, websocket: true }), fast)).websocket,
        "rejected",
      );
  } finally {
    await close(server);
  }
});

test("HTTPS reports an untrusted certificate and only uses it for insecure upstreams", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "probe-tls-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-keyout",
        join(dir, "key.pem"),
        "-out",
        join(dir, "cert.pem"),
        "-days",
        "1",
        "-subj",
        "/CN=probe-test",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );
  } catch {
    rmSync(dir, { recursive: true, force: true });
    t.skip("openssl is not available");
    return;
  }
  const server = createHttpsServer(
    { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) },
    (_request, response) => response.end("secure"),
  );
  const port = await listen(server);
  try {
    const strict = await runProbe(job(port, { scheme: "https", websocket: true }), fast);
    assert.equal(strict.tcp, "ok");
    assert.equal(strict.tls, "invalid");
    assert.equal(strict.http, null, "an untrusted certificate is not used without insecure");
    assert.equal(strict.websocket, "not_tested");
    const insecure = await runProbe(job(port, { scheme: "https", insecure: true }), fast);
    assert.equal(insecure.tls, "invalid");
    assert.deepEqual(insecure.http, { status: 200 });
    // Plain HTTP to a TLS port: TCP ok, no usable HTTP status.
    const plain = await runProbe(job(port), fast);
    assert.equal(plain.tcp, "ok");
    assert.equal(plain.tls, null);
  } finally {
    await close(server);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the agent refuses its own hard-blocked targets without connecting", async () => {
  let ran = false;
  const run = async () => {
    ran = true;
    return { tcp: "ok" as const, http: null, tls: null, websocket: null, latencyMs: 1 };
  };
  for (const host of ["127.0.0.1", "169.254.169.254", "10.0.0.5"]) {
    const result = await probeLocally(job(80, { host, websocket: true }), "10.0.0.0/8", run);
    assert.deepEqual(result, {
      tcp: "error",
      http: null,
      tls: null,
      websocket: "not_tested",
      latencyMs: null,
    });
  }
  assert.equal(ran, false);
  assert.equal((await probeLocally(job(80, { host: "10.20.50.20" }), "", run)).tcp, "ok");
  assert.equal(ran, true);
});

test("probe input, batches and reports accept only the documented shapes", () => {
  const base = { host: "10.20.50.20", port: 8080, scheme: "http" };
  assert.equal(probeInputSchema.parse(base).path, "/");
  for (const path of ["relative", "/a b", "/a\r\nx: y", "/#frag", `/${"a".repeat(256)}`])
    assert.equal(probeInputSchema.safeParse({ ...base, path }).success, false, path);
  assert.ok(probeInputSchema.safeParse({ ...base, path: "/api/v1?x=1&y=%20" }).success);
  assert.equal(probeInputSchema.safeParse({ ...base, port: 0 }).success, false);
  assert.equal(probeInputSchema.safeParse({ ...base, extra: true }).success, false);

  const report = {
    agentId: "apps-gateway-abc",
    probeId: randomUUID(),
    tcp: "ok",
    http: { status: 200 },
    tls: null,
    websocket: null,
    latencyMs: 3,
  };
  assert.ok(probeReportSchema.safeParse(report).success);
  assert.equal(probeReportSchema.safeParse({ ...report, body: "<html>" }).success, false);
  assert.equal(probeReportSchema.safeParse({ ...report, tcp: "ECONNREFUSED" }).success, false);
  assert.equal(
    probeBatchSchema.safeParse({ probes: [{ ...job(80), headers: {} }], cursor: 1 }).success,
    false,
  );
});

test("a probe is pending until every online gateway answered or its deadline passed", () => {
  const created = 1_000_000;
  assert.equal(probeStatus(created, [], ["a"], created + 1000), "pending");
  assert.equal(probeStatus(created, ["a"], ["a", "b"], created + 1000), "pending");
  assert.equal(probeStatus(created, ["a", "b"], ["a", "b"], created + 1000), "done");
  assert.equal(probeStatus(created, [], [], created), "done", "no online gateway to wait for");
  assert.equal(probeStatus(created, [], ["a"], created + PROBE_DEADLINE_MS), "done");
  assert.equal(probeStatus(created, ["a"], ["a"], created + PROBE_TTL_MS), "expired");
});
