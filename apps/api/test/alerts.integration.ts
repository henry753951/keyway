import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const database = testDatabaseUrl().href;
const db = createDb(database);
const people: string[] = [];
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
const token = randomUUID();
const config = readConfig({
  ...process.env,
  DATABASE_URL: database,
  ALERTMANAGER_WEBHOOK_TOKEN: token,
});
const app = createApp({ db, config });
const fingerprint = randomUUID().replaceAll("-", "");
const startsAt = new Date().toISOString();
const payload = (status: string, severity = "critical") => ({
  version: "4",
  receiver: "keyway",
  status,
  groupKey: fingerprint,
  alerts: [{ fingerprint, startsAt, status, labels: { alertname: "ExampleAlert", severity } }],
});
const send = (data: unknown, secret: string = token, api = app) =>
  api.request("/api/v1/internal/alerts", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + secret },
    body: JSON.stringify(data),
  });
const active = (session: string) =>
  app.request("/api/v1/admin/alerts/active", {
    headers: { cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + session },
  });
try {
  const admin = await person("admin");
  const member = await person("member");
  const firing = payload("firing");
  assert.equal(
    (
      await send(
        firing,
        token,
        createApp({
          db,
          config: readConfig({
            ...process.env,
            DATABASE_URL: database,
            ALERTMANAGER_WEBHOOK_TOKEN: undefined,
          }),
        }),
      )
    ).status,
    404,
  );
  assert.equal((await send(firing, "wrong")).status, 401);
  assert.equal((await send({})).status, 400);
  assert.equal((await send("x".repeat(262145))).status, 413);
  assert.equal((await active(member)).status, 403);
  assert.equal((await send(payload("firing", "info"))).status, 200);
  assert.equal(await db.systemAlert.count({ where: { fingerprint } }), 0);
  const responses = await Promise.all([send(firing), send(firing)]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200],
  );
  const notifications = () =>
    db.notification.findMany({
      where: { topic: "alerts.system_alert", recipientId: { in: people } },
    });
  const rows = await notifications();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.recipientId, people[0]);
  assert.equal(rows[0]!.inbox, true);
  assert.equal(await db.notificationDelivery.count({ where: { notificationId: rows[0]!.id } }), 0);
  const list = await active(admin);
  assert.equal(list.status, 200);
  assert.match(await list.text(), /ExampleAlert/);
  assert.equal((await send(payload("resolved"))).status, 200);
  assert.equal((await send(firing)).status, 200);
  assert.doesNotMatch(await (await active(admin)).text(), /ExampleAlert/);
  assert.equal((await notifications()).length, 1);
  assert.equal(((await notifications())[0]!.data as { status: string }).status, "resolved");
} finally {
  await db.systemAlert.deleteMany({ where: { fingerprint } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
