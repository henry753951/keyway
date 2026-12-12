import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { githubPeopleSchema } from "../src/features/inventory/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "fixture-only-".repeat(4),
  SYNC_GITHUB_APP_ID: "1",
  SYNC_GITHUB_INSTALLATION_ID: "2",
  SYNC_GITHUB_PRIVATE_KEY_PEM: "fixture-only-not-used",
  SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
  SYNC_GITHUB_ORG: "example-org",
});
const org = config.SYNC_GITHUB_ORG!;
const path = "/api/v1/admin/sync/github/people";
try {
  await db.githubGrant.deleteMany();
  await db.inventoryRun.deleteMany();
  await db.inventorySource.deleteMany();
  await db.user.deleteMany({ where: { username: { startsWith: "people-fixture-" } } });
  const adminRole = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "Administrator" },
  });
  const person = (name: string, githubId: string, extra: object = {}) =>
    db.user.create({
      data: {
        username: `people-fixture-${name}`,
        email: `people-fixture-${name}@example.invalid`,
        displayName: `Fixture ${name}`,
        status: "ACTIVE",
        activatedAt: new Date(),
        identities: { create: { provider: "GITHUB", providerUserId: githubId, username: name } },
        ...extra,
      },
    });
  await person("admin", "201", {
    roles: { create: { roleId: adminRole.id } },
    sessions: {
      create: {
        tokenHash: sessionDigest("people-fixture-admin"),
        authMethod: "INVITE",
        expiresAt: new Date(Date.now() + 600_000),
      },
    },
  });
  await person("invitee", "202");
  await person("held", "203");
  const viewer = await person("viewer", "204", {
    sessions: {
      create: {
        tokenHash: sessionDigest("people-fixture-viewer"),
        authMethod: "INVITE",
        expiresAt: new Date(Date.now() + 600_000),
      },
    },
  });
  const sent = new Date(Date.now() - 2 * 24 * 60 * 60_000);
  await db.githubGrant.createMany({
    data: [
      { organization: org, providerUserId: "201", scope: "", username: "admin", state: "owned" },
      {
        organization: org,
        providerUserId: "202",
        scope: "",
        username: "invitee",
        state: "owned",
        invitationId: 77,
      },
      { organization: org, providerUserId: "203", scope: "", username: "held", state: "review" },
      // Another organization's ledger is not this source's business.
      {
        organization: "other-org",
        providerUserId: "204",
        scope: "",
        username: "viewer",
        state: "review",
      },
    ],
  });
  await db.githubGrant.update({
    where: {
      organization_providerUserId_scope: { organization: org, providerUserId: "202", scope: "" },
    },
    data: { updatedAt: sent },
  });
  await db.inventorySource.create({
    data: {
      provider: "github",
      target: org,
      observedAt: new Date(),
      snapshot: {
        members: [
          { id: "201", login: "admin", profileUrl: "https://github.com/admin", teams: [] },
          { id: "299", login: "outsider", profileUrl: "https://github.com/outsider", teams: [] },
        ],
        resources: [],
      },
    },
  });
  const api = createApp({ db, config });
  const cookie = (token: string) => ({
    cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
  });
  assert.equal((await api.request(path)).status, 403, "anonymous requests are refused");
  assert.equal(
    (await api.request(path, { headers: cookie("people-fixture-viewer") })).status,
    403,
    "members without the admin role are refused",
  );
  const response = await api.request(path, { headers: cookie("people-fixture-admin") });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = githubPeopleSchema.parse(await response.json());
  assert.equal(body.mode, "membership");
  const status = Object.fromEntries(body.people.map((row) => [row.githubId, row.status]));
  assert.deepEqual(status, {
    "201": "member",
    "202": "invited",
    "203": "review",
    "204": "waiting",
    "299": "outside",
  });
  assert.equal(body.people[0]?.status, "review");
  const invitee = body.people.find((row) => row.githubId === "202")!;
  assert.equal(invitee.since, sent.toISOString());
  assert.equal(invitee.account?.displayName, "Fixture invitee");
  assert.equal(JSON.stringify(body).includes("fixture-only-not-used"), false);
  assert.equal(await db.githubGrant.count({ where: { organization: org } }), 3, "read only");
  await db.user.delete({ where: { id: viewer.id } });
  console.log("GitHub people verified: admin-only, ledger statuses, snapshot members, read only.");
} finally {
  await db.user.deleteMany({ where: { username: { startsWith: "people-fixture-" } } });
  await db.githubGrant.deleteMany();
  await db.inventorySource.deleteMany();
  await db.$disconnect();
}
