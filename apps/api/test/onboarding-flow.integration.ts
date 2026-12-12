import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { ONBOARDING_VERSION as V } from "../src/features/onboarding/progress.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { gatewayEnv } from "./gateway-env.ts";
import { testDatabaseUrl } from "./test-database.ts";

const env = {
  DATABASE_URL: testDatabaseUrl().href,
  PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN,
  OTP_SECRET: process.env.OTP_SECRET,
};
const db = createDb(env.DATABASE_URL);
const config = readConfig({
  ...env,
  ...gatewayEnv,
  APP_ROUTE_INTERNAL_SUFFIX: "internal.example.test",
  SYNC_GITHUB_ORG: "sample-org",
});
const api = createApp({ db, config });
const prefix = `onboarding-${randomUUID().slice(0, 8)}`;
const users = [randomUUID(), randomUUID()];
const tokens = [sessionToken(), sessionToken()];

function call(user: number | null, body?: unknown, origin = config.PUBLIC_ORIGIN) {
  return api.request("/api/v1/me/onboarding", {
    method: body === undefined ? "GET" : "PUT",
    headers: {
      origin,
      ...(user === null
        ? {}
        : { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

try {
  for (let index = 0; index < users.length; index++)
    await db.user.create({
      data: {
        id: users[index]!,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@example.test`,
        displayName: prefix,
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
        sessions: {
          create: {
            tokenHash: sessionDigest(tokens[index]!),
            authMethod: "EMAIL",
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });

  assert.equal((await call(null)).status, 401);
  assert.equal((await call(null, { version: V, outcome: "dismissed" })).status, 401);
  const unconfigured = createApp({ db, config: readConfig(env) });
  const headers = { cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + tokens[0] };
  const plain = await unconfigured.request("/api/v1/me/onboarding", { headers });
  assert.deepEqual(await plain.json(), {
    version: V,
    show: true,
    outcome: null,
    github: null,
    appRouteSuffix: null,
    appRouteInternalSuffix: null,
  });
  const first = await call(0);
  assert.equal(first.status, 200);
  // Membership sync is off unless configured, so the guide promises no invitation.
  assert.deepEqual(await first.json(), {
    version: V,
    show: true,
    outcome: null,
    github: { organization: "sample-org", invites: false },
    appRouteSuffix: "apps.example.test",
    appRouteInternalSuffix: "internal.example.test",
  });

  // With membership sync on, the guide may say that linking GitHub leads to an invitation.
  const syncing = createApp({
    db,
    config: readConfig({
      ...env,
      ...gatewayEnv,
      SYNC_GITHUB_ORG: "sample-org",
      SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
      SYNC_GITHUB_APP_ID: "1",
      SYNC_GITHUB_INSTALLATION_ID: "2",
      SYNC_GITHUB_PRIVATE_KEY_PEM: "placeholder-never-used",
    }),
  });
  const withInvites = await syncing.request("/api/v1/me/onboarding", { headers });
  assert.deepEqual(await withInvites.json(), {
    version: V,
    show: true,
    outcome: null,
    github: { organization: "sample-org", invites: true },
    appRouteSuffix: gatewayEnv.APP_ROUTE_SUFFIX,
    appRouteInternalSuffix: gatewayEnv.APP_ROUTE_SUFFIX,
  });

  // Writes need the site's origin and a valid body; nothing is stored otherwise.
  assert.equal(
    (await call(0, { version: V, outcome: "dismissed" }, "https://evil.example")).status,
    403,
  );
  for (const body of [
    {},
    { version: V, outcome: "skipped" },
    { version: V, outcome: "completed", userId: users[1] },
  ])
    assert.equal((await call(0, body)).status, 400, JSON.stringify(body));
  assert.equal((await call(0, { version: V + 1, outcome: "completed" })).status, 409);
  assert.equal(await db.onboardingProgress.count({ where: { userId: { in: users } } }), 0);

  const dismissed = await call(0, { version: V, outcome: "dismissed" });
  assert.equal(dismissed.status, 200);
  assert.deepEqual(await dismissed.json(), {
    version: V,
    show: false,
    outcome: "dismissed",
    github: { organization: "sample-org", invites: false },
    appRouteSuffix: gatewayEnv.APP_ROUTE_SUFFIX,
    appRouteInternalSuffix: "internal.example.test",
  });
  assert.equal(((await (await call(0)).json()) as { show: boolean }).show, false);
  // Another person's guide is untouched.
  assert.equal(((await (await call(1)).json()) as { show: boolean }).show, true);

  // Finishing later counts; closing it again afterwards does not undo that.
  assert.equal(
    ((await (await call(0, { version: V, outcome: "completed" })).json()) as { outcome: string })
      .outcome,
    "completed",
  );
  assert.equal(
    ((await (await call(0, { version: V, outcome: "dismissed" })).json()) as { outcome: string })
      .outcome,
    "completed",
  );
  const row = await db.onboardingProgress.findUniqueOrThrow({ where: { userId: users[0]! } });
  assert.equal(row.outcome, "COMPLETED");
  assert.equal(row.version, V);

  // A close racing the first completion must never undo it.
  const responses = await Promise.all([
    call(1, { version: V, outcome: "completed" }),
    call(1, { version: V, outcome: "dismissed" }),
  ]);
  for (const response of responses) assert.equal(response.status, 200);
  assert.equal(((await (await call(1)).json()) as { outcome: string }).outcome, "completed");

  // An old server must leave progress written by a newer revision untouched.
  await db.onboardingProgress.update({ where: { userId: users[1]! }, data: { version: V + 1 } });
  assert.equal((await call(1, { version: V, outcome: "dismissed" })).status, 409);
  const newer = await db.onboardingProgress.findUniqueOrThrow({ where: { userId: users[1]! } });
  assert.equal(newer.version, V + 1);
  assert.equal(newer.outcome, "COMPLETED");

  // Deleting the account removes its guide progress.
  await db.user.delete({ where: { id: users[0]! } });
  assert.equal(await db.onboardingProgress.count({ where: { userId: users[0]! } }), 0);
  console.log(
    "Onboarding: per-user progress, origin and body checks, revisions and no downgrade passed.",
  );
} finally {
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
