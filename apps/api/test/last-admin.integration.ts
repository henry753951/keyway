import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
const users: { id: string; token: string }[] = [];

try {
  const activeAdmins = await db.user.count({
    where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } },
  });
  assert.equal(activeAdmins, 0, "the isolated test database must not contain other admins");
  await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "admin" },
  });
  for (const number of [1, 2]) {
    const user = await db.user.create({
      data: {
        username: `last-admin-${number}-${suffix}`,
        email: `last-admin-${number}-${suffix}@example.test`,
        displayName: `Last Admin ${number}`,
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: { create: [{ role: { connect: { key: "admin" } } }] },
      },
    });
    const token = sessionToken();
    users.push({ id: user.id, token });
    await db.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionDigest(token),
        strongVerified: true,
        authMethod: "PASSKEY",
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
  }
  const api = createApp({ db, config });
  const responses = await Promise.all(
    users.map(({ id, token }) =>
      api.request(`/api/v1/admin/users/${id}`, {
        method: "PATCH",
        headers: {
          origin: config.PUBLIC_ORIGIN,
          cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "DISABLED" }),
      }),
    ),
  );
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  assert.equal(
    await db.user.count({
      where: {
        id: { in: users.map(({ id }) => id) },
        status: "ACTIVE",
        roles: { some: { role: { key: "admin" } } },
      },
    }),
    1,
  );
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: { in: users.map(({ id }) => id) }, action: "user.update" },
    }),
    1,
  );
  process.stdout.write("Concurrent demotion preserved one active admin.\n");
} finally {
  const ids = users.map(({ id }) => id);
  await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
