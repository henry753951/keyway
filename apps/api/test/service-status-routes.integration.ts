import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const database = testDatabaseUrl().href;
const db = createDb(database);
const servers: Server[] = [];
const people: string[] = [];
const targets = [
  { id: "docs", name: "Private documents backend", memberName: "文件" },
  { id: "restricted", name: "Restricted service" },
];

async function start(server: Server) {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}

async function person(key: "admin" | "member") {
  const role = await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
  const id = randomUUID();
  const username = "status-" + id.slice(0, 8);
  const token = sessionToken();
  people.push(id);
  await db.user.create({
    data: {
      id,
      username,
      email: username + "@example.test",
      displayName: username,
      activatedAt: new Date(),
      status: "ACTIVE",
      roles: { create: [{ roleId: role.id }] },
    },
  });
  await db.session.create({
    data: {
      userId: id,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}

async function startApi(url?: string) {
  const config = readConfig({
    ...process.env,
    DATABASE_URL: database,
    KEYWAY_MONITORING_JSON: url ? JSON.stringify({ url, targets }) : undefined,
  });
  const app = createApp({ db, config });
  const base = await start(createServer(getRequestListener(app.fetch)));
  return (path: string, token?: string) =>
    fetch(base + "/api/v1/status/" + path, {
      redirect: "error",
      headers: token ? { cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + token } : {},
    });
}

try {
  const queries: string[] = [];
  const url = await start(
    createServer(async (req, res) => {
      const range = req.url === "/api/v1/query_range";
      if (req.method !== "POST" || (!range && req.url !== "/api/v1/query")) {
        res.writeHead(404).end();
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      queries.push(new URLSearchParams(body).get("query") ?? "");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "success",
          data: { resultType: range ? "matrix" : "vector", result: [] },
        }),
      );
    }),
  );
  const admin = await person("admin");
  const member = await person("member");
  const off = await startApi();
  const unconfigured = await off("monitoring", member);
  assert.equal(unconfigured.status, 200);
  assert.deepEqual(await unconfigured.json(), { configured: false });
  const get = await startApi(url);
  const detail = "monitoring/docs?range=24h";
  for (const path of ["monitoring", detail, "incidents"])
    assert.equal((await get(path)).status, 401);
  for (const path of [detail, "monitoring/restricted?range=24h", "incidents"])
    assert.equal((await get(path, member)).status, 403);
  assert.equal((await get("monitoring/docs?range=invalid", admin)).status, 400);
  assert.equal(queries.length, 0, "unauthorized and malformed requests do not query metrics");

  const checkMember = async (token: string) => {
    const response = await get("monitoring", token);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      configured: true,
      view: "member",
      services: [{ name: "文件", state: "unknown" }],
    });
  };
  await checkMember(member);
  const overview = await get("monitoring", admin);
  assert.equal(overview.status, 200);
  const body = (await overview.json()) as {
    configured: boolean;
    view: string;
    services: { id: string; name: string; state: string; history: unknown[] }[];
  };
  assert.equal(body.configured, true);
  assert.equal(body.view, "admin");
  assert.deepEqual(
    body.services.map((s) => s.id),
    ["docs", "restricted"],
  );
  assert.equal(body.services[0]?.name, targets[0]!.name);
  assert.equal(body.services[0]?.state, "unknown");
  assert.deepEqual(body.services[0]?.history, Array(90).fill(null));
  assert.equal((await get("monitoring/missing?range=24h", admin)).status, 404);

  const single = await get(detail, admin);
  assert.equal(single.status, 200);
  const service = (await single.json()) as { id: string; range: string; availability: unknown[] };
  assert.equal(service.id, "docs");
  assert.equal(service.range, "24h");
  assert.deepEqual(service.availability, Array(96).fill(null));
  assert.doesNotMatch(JSON.stringify(service), /restricted/i);
  const log = await get("incidents", admin);
  assert.equal(log.status, 200);
  assert.deepEqual(((await log.json()) as { incidents: unknown[] }).incidents, []);
  assert.ok(queries.some((q) => q.includes('id="docs"')));
  assert.ok(queries.every((q) => q.includes('job="keyway-probes"')));

  // After warming any administrator caches, recheck a member against the same paths.
  await checkMember(member);
  for (const path of [detail, "incidents"]) assert.equal((await get(path, member)).status, 403);
  process.stdout.write(
    "Service status visibility, empty probes, details and incident access verified.\n",
  );
} finally {
  for (const server of servers.reverse()) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await db.session.deleteMany({ where: { userId: { in: people } } });
  await db.userRole.deleteMany({ where: { userId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
