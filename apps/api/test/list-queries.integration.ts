import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { createApp } from "../src/app.ts";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// List endpoints read a fixed number of statements, however many rows they return (no N+1).
const databaseUrl = testDatabaseUrl();
const keys = generateKeyPairSync("ed25519");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.example.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: "agent-".padEnd(40, "x"),
});
const client = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl.href }),
  log: [{ emit: "event", level: "query" }],
});
let statements = 0;
const seen: string[] = [];
client.$on("query", (event) => {
  statements++;
  seen.push(event.query.slice(0, 160));
});
const db = client as unknown as Db;
assert.equal(await db.user.count(), 0, "List query checks need an empty isolated database");
const app = createApp({ db, config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);

try {
  for (const key of ["admin", "member", `lab-${suffix}`])
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: `lister-${suffix}`,
      email: `lister-${suffix}@example.test`,
      displayName: "Lister",
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: ["admin", `lab-${suffix}`].map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  const call = (path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.20.0.0/16", label: "office" })).status,
    200,
  );
  let made = 0;
  const addRoutes = async (count: number) => {
    for (let index = 0; index < count; index++, made++) {
      const response = await call("/admin/app-routes", {
        name: `Service ${made}`,
        hostnameLabel: `svc-${made}-${suffix}`,
        upstream: { scheme: "http", host: `10.20.50.${20 + made}`, port: 8080, insecure: false },
        enabled: true,
        accessPolicy: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: true } },
        accessRoles: [`lab-${suffix}`],
        sourceAllowlist: ["203.0.113.7", "198.51.100.0/24"],
        listed: true,
        directoryRoles: [`lab-${suffix}`],
      });
      assert.equal(response.status, 200, await response.clone().text());
    }
    await db.application.create({
      data: {
        slug: `bookmark-${made}-${suffix}`,
        name: `Bookmark ${made}`,
        description: "",
        category: "Tools",
        type: "BOOKMARK",
        url: `https://example.test/${made}`,
        enabled: true,
        listed: true,
        ownerId: user.id,
        roles: { create: [{ role: { connect: { key: `lab-${suffix}` } } }] },
        directoryRoles: { create: [{ role: { connect: { key: `lab-${suffix}` } } }] },
        links: { create: [{ label: "Docs", url: "https://example.test/docs", position: 0 }] },
      },
    });
    await db.user.create({
      data: {
        username: `colleague-${made}-${suffix}`,
        email: `colleague-${made}-${suffix}@example.test`,
        displayName: `Colleague ${made}`,
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: { create: [{ role: { connect: { key: `lab-${suffix}` } } }] },
      },
    });
  };
  const measure = async (path: string) => {
    statements = 0;
    seen.length = 0;
    const response = await call(path);
    assert.equal(response.status, 200, path);
    const body = (await response.json()) as unknown;
    // SHOW_SQL=<file> writes each request's statements there, to see what a regression added.
    if (process.env.SHOW_SQL)
      appendFileSync(process.env.SHOW_SQL, `== ${path}\n${seen.join("\n")}\n`);
    return { statements, body };
  };
  const lists = [
    "/admin/app-routes",
    "/admin/apps",
    "/apps",
    "/admin/app-categories",
    "/admin/users",
    "/admin/access-tokens",
  ];

  await addRoutes(2);
  const few: (readonly [string, Awaited<ReturnType<typeof measure>>])[] = [];
  for (const path of lists) few.push([path, await measure(path)] as const);
  await addRoutes(4);
  for (const [path, before] of few) {
    const after = await measure(path);
    assert.equal(
      after.statements,
      before.statements,
      `${path} reads ${before.statements} statements for few rows, ${after.statements} for more`,
    );
  }

  const overview = (await measure("/admin/app-routes")).body as {
    routes: { hostname: string; name: string; rules: unknown[]; accessRoles: string[] }[];
  };
  assert.equal(overview.routes.length, 6);
  assert.deepEqual(
    overview.routes.map((route) => route.name),
    [0, 1, 2, 3, 4, 5].map((index) => `Service ${index}`),
    "routes stay ordered by hostname",
  );
  for (const route of overview.routes) assert.deepEqual(route.accessRoles, [`lab-${suffix}`]);
  const directory = (await measure("/apps")).body as { name: string; links: unknown[] }[];
  assert.equal(directory.length, 8, "six routes and two bookmarks");
  assert.equal(directory.filter((entry) => entry.links.length === 1).length, 2);
  process.stdout.write(
    `List endpoints read a fixed number of statements (${few
      .map(([path, { statements: count }]) => `${path} ${count}`)
      .join(", ")}).\n`,
  );
} finally {
  await db.appRoute.deleteMany();
  await db.application.deleteMany();
  await db.user.deleteMany();
  await client.$disconnect();
}
