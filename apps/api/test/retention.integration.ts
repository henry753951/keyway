import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { sessionDigest, sessionToken } from "../src/lib/security.ts";
import { pruneHistory } from "../src/features/retention/retention.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Retention database must be empty");
const now = new Date();
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
try {
  const user = await db.user.create({
    data: { username: "retention", email: "retention@keyway.test", displayName: "Retention" },
  });
  const session = (createdAt: Date, expiresAt: Date, revokedAt: Date | null = null) =>
    db.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: "PASSKEY",
        createdAt,
        expiresAt,
        revokedAt,
      },
    });
  const active = await session(daysAgo(40), daysAgo(-5));
  const recentlyRevoked = await session(daysAgo(10), daysAgo(-5), daysAgo(3));
  await session(daysAgo(60), daysAgo(31));
  await session(daysAgo(60), daysAgo(-5), daysAgo(31));
  await db.auditEvent.createMany({
    data: [
      { action: "old", targetType: "test", outcome: "success", createdAt: daysAgo(31) },
      { action: "recent", targetType: "test", outcome: "success", createdAt: daysAgo(29) },
    ],
  });
  await db.oidcArtifact.createMany({
    data: [
      { kind: "AccessToken", id: "old", ciphertext: new Uint8Array(1), expiresAt: daysAgo(2) },
      { kind: "AccessToken", id: "live", ciphertext: new Uint8Array(1), expiresAt: daysAgo(-1) },
      { kind: "Grant", id: "open", ciphertext: new Uint8Array(1), expiresAt: null },
    ],
  });
  const notification = (createdAt: Date) =>
    db.notification.create({
      data: {
        recipientId: user.id,
        topic: "security.mfa_changed",
        category: "security",
        subjectType: "user",
        subjectId: user.id,
        data: { change: "enabled" },
        url: "/security/authenticator",
        dedupeKey: `retention:${createdAt.toISOString()}`,
        createdAt,
      },
    });
  const oldNotice = await notification(daysAgo(31));
  const recentNotice = await notification(daysAgo(29));
  await db.notificationActionToken.createMany({
    data: [
      {
        notificationId: recentNotice.id,
        tokenHash: "a".repeat(64),
        actions: ["x"],
        expiresAt: daysAgo(2),
      },
      {
        notificationId: recentNotice.id,
        tokenHash: "b".repeat(64),
        actions: ["x"],
        expiresAt: daysAgo(-1),
      },
    ],
  });
  // 205 old configurations and 5 from today: the newest 200 stay, plus anything under 7 days.
  for (let index = 0; index < 210; index++)
    await db.gatewayConfigVersion.create({
      data: { body: "{}", signature: "test", createdAt: index < 205 ? daysAgo(10) : now },
    });
  // Route history: 180 days, but a route's current revision always stays.
  const application = await db.application.create({
    data: {
      slug: "route-kept",
      name: "Kept",
      category: "x",
      type: "FORWARD_AUTH",
      url: "https://x/",
    },
  });
  const route = await db.appRoute.create({
    data: {
      hostnameLabel: "kept",
      upstreamScheme: "http",
      upstreamHost: "10.20.0.5",
      upstreamPort: 80,
      sourceAllowlist: [],
      applicationId: application.id,
      revision: 3,
    },
  });
  for (const [revision, age] of [
    [1, 400],
    [2, 200],
    [3, 190],
  ] as const)
    await db.appRouteRevision.create({
      data: {
        routeId: route.id,
        revision,
        data: {},
        changed: [],
        source: "WEB",
        createdAt: daysAgo(age),
      },
    });

  const counts = await pruneHistory(db, now);
  assert.equal(counts.sessions, 2, "only sessions ended more than 30 days ago go");
  assert.deepEqual(
    (await db.session.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } })).map(
      (row) => row.id,
    ),
    [active.id, recentlyRevoked.id],
  );
  assert.deepEqual(
    (await db.auditEvent.findMany()).map((row) => row.action),
    ["recent"],
    "audit events are kept 30 days",
  );
  assert.deepEqual(
    (await db.oidcArtifact.findMany({ orderBy: { id: "asc" } })).map((row) => row.id),
    ["live", "open"],
    "only artifacts expired over a day ago go",
  );
  assert.deepEqual(
    (await db.notification.findMany({ select: { id: true } })).map((row) => row.id),
    [recentNotice.id],
    "the inbox keeps 30 days",
  );
  assert.ok(oldNotice.id);
  assert.deepEqual(
    (await db.notificationActionToken.findMany()).map((row) => row.tokenHash),
    ["b".repeat(64)],
    "expired action tokens go a day after expiry",
  );
  const versions = await db.gatewayConfigVersion.findMany({ orderBy: { version: "asc" } });
  assert.equal(versions.length, 200, "the newest 200 gateway configurations stay");
  assert.equal(versions.at(-1)?.version, 210, "the newest configuration is never removed");
  assert.equal(counts.routeRevisions, 2);
  assert.deepEqual(
    (await db.appRouteRevision.findMany()).map((row) => row.revision),
    [3],
    "old history goes; the current revision stays",
  );
  assert.deepEqual(
    Object.values(await pruneHistory(db, now)).filter(Boolean),
    [],
    "pruning twice is a no-op",
  );

  // A backlog drains in bounded batches over several runs; recent rows are never touched.
  await db.auditEvent.createMany({
    data: Array.from({ length: 25 }, (_, index) => ({
      action: `backlog-${index}`,
      targetType: "test",
      outcome: "success",
      createdAt: daysAgo(40 + index),
    })),
  });
  const small = { batchRows: 10, maxBatches: 2, pauseMs: 0 };
  assert.equal((await pruneHistory(db, now, small)).auditEvents, 20, "one run stops at its cap");
  assert.equal(await db.auditEvent.count(), 6);
  assert.equal((await pruneHistory(db, now, small)).auditEvents, 5, "the next run finishes");
  assert.deepEqual(
    (await db.auditEvent.findMany()).map((row) => row.action),
    ["recent"],
  );
  process.stdout.write(
    "Retention keeps active data, 30 days of history, the newest gateway configurations and 180 days of route history.\n",
  );
} finally {
  await db.appRoute.deleteMany();
  await db.application.deleteMany({ where: { slug: "route-kept" } });
  await db.gatewayConfigVersion.deleteMany();
  await db.oidcArtifact.deleteMany();
  await db.auditEvent.deleteMany();
  await db.user.deleteMany();
  await db.$disconnect();
}
