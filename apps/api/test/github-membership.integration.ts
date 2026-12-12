import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createDb } from "../src/lib/db.ts";
import { readInventoryConfig } from "../src/lib/config.ts";
import { syncGithubMembership } from "../src/features/inventory/github-membership.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const config = readInventoryConfig({
  DATABASE_URL: url.href,
  SYNC_GITHUB_ORG: "example-org",
  SYNC_GITHUB_APP_ID: "1",
  SYNC_GITHUB_INSTALLATION_ID: "2",
  SYNC_GITHUB_PRIVATE_KEY_PEM: keys.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
  SYNC_GITHUB_ADMIN_TEAM: "administrator",
});
const users: string[] = [],
  writes: string[] = [];
const orgMembers = new Set([501]);
const teamMembers = new Set<number>();
const adminMembers = new Set<number>();
const invitations = new Map<number, number>();
let failWrite = false,
  wrongId = false;
const send = (async (input, init) => {
  const path = new URL(String(input)).pathname,
    method = init?.method ?? "GET";
  if (path === "/app/installations/2")
    return Response.json({ account: { login: "example-org" }, target_type: "Organization" });
  if (path.endsWith("/access_tokens")) {
    assert.deepEqual(JSON.parse(String(init?.body)), { permissions: { members: "write" } });
    return Response.json({ token: "fixture", permissions: { members: "write" } });
  }
  if (path.startsWith("/user/")) {
    const id = Number(path.split("/").at(-1));
    return Response.json({ id: wrongId ? id + 1 : id, login: `current-${id}` });
  }
  if (method !== "GET") {
    writes.push(`${method} ${path}`);
    if (failWrite) return new Response(null, { status: 503 });
    if (path.endsWith("/invitations")) {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.role, "direct_member");
      assert.equal(body.email, undefined);
      const id = 700 + body.invitee_id;
      invitations.set(id, body.invitee_id);
      return Response.json({ id, login: `current-${body.invitee_id}`, role: "direct_member" });
    }
    if (path.includes("/teams/")) {
      const id = Number(path.split("-").at(-1));
      if (method === "PUT") {
        assert.deepEqual(JSON.parse(String(init?.body)), { role: "member" });
        teamMembers.add(id);
        return Response.json({ state: "active", role: "member" });
      }
      teamMembers.delete(id);
      return new Response(null, { status: 204 });
    }
    const id = Number(path.split("-").at(-1));
    orgMembers.delete(id);
    return new Response(null, { status: 204 });
  }
  if (path.endsWith("/invitations"))
    return Response.json(
      [...invitations].map(([id, who]) => ({ id, login: `current-${who}`, role: "direct_member" })),
    );
  if (path.endsWith("/teams/administrator")) return Response.json({ slug: "administrator" });
  if (path.includes("/memberships/")) {
    const id = Number(path.split("-").at(-1));
    const found = path.includes("/teams/") ? teamMembers.has(id) : orgMembers.has(id);
    return found
      ? Response.json({
          role: !path.includes("/teams/") && adminMembers.has(id) ? "admin" : "member",
          state: "active",
        })
      : new Response(null, { status: 404 });
  }
  if (path.endsWith("/teams")) return Response.json([{ slug: "administrator" }]);
  if (path.endsWith("/members")) {
    const set = path.includes("/teams/") ? teamMembers : orgMembers;
    return Response.json([...set].map((id) => ({ id, login: `current-${id}` })));
  }
  throw new Error(`unexpected fixture endpoint ${path}`);
}) as typeof fetch;
const signal = new AbortController().signal;
const sync = (valid = true) => syncGithubMembership(db, config, signal, async () => valid, send);
try {
  await db.githubGrant.deleteMany();
  const role = await db.role.upsert({
    where: { key: "admin" },
    create: { key: "admin", label: "Admin" },
    update: {},
  });
  for (const [id, admin] of [
    [501, true],
    [502, false],
  ] as const) {
    const user = await db.user.create({
      data: {
        username: `github-fixture-${id}`,
        email: `github-${id}@example.invalid`,
        displayName: "Fixture",
        status: "ACTIVE",
        activatedAt: new Date(),
        ...(admin ? { roles: { create: { roleId: role.id } } } : {}),
        identities: {
          create: { provider: "GITHUB", providerUserId: String(id), username: "outdated-login" },
        },
      },
    });
    users.push(user.id);
  }
  const first = await sync();
  assert.deepEqual(first.membership, { invited: 1, addedTeams: 1, removed: 0, reviews: 0 });
  assert.equal(
    await db.githubGrant.count({ where: { providerUserId: "501", scope: "" } }),
    0,
    "original org membership never adopted",
  );
  assert.ok(
    writes.some((path) => path.endsWith("/current-501")),
    "resolve stable ID to the current username",
  );
  const count = writes.length;
  await sync();
  assert.equal(writes.length, count, "pending invites and existing team grants are not duplicated");
  invitations.clear();
  orgMembers.add(502);
  await db.user.update({ where: { id: users[1]! }, data: { status: "DISABLED" } });
  await db.externalIdentity.deleteMany({ where: { userId: users[0]! } });
  const removal = await sync();
  assert.equal(removal.membership.removed, 2);
  assert.ok(orgMembers.has(501), "original GitHub member is retained after unlink");
  assert.equal(orgMembers.has(502), false, "only the Keyway-created member is removed");
  assert.equal(teamMembers.size, 0, "only the Keyway-created Team grant is removed");
  await db.user.update({ where: { id: users[1]! }, data: { status: "ACTIVE" } });
  const before = writes.length;
  await assert.rejects(sync(false), /lease_expired/);
  assert.equal(writes.length, before);
  wrongId = true;
  await assert.rejects(sync(), /account_mismatch/);
  assert.equal(writes.length, before);
  wrongId = false;
  failWrite = true;
  await assert.rejects(sync(), /provider_unavailable/);
  failWrite = false;
  const grant502 = () =>
    db.githubGrant.findUniqueOrThrow({
      where: {
        organization_providerUserId_scope: {
          organization: "example-org",
          providerUserId: "502",
          scope: "",
        },
      },
    });
  assert.equal((await grant502()).state, "applying", "the failed write leaves its intent");
  // The write never landed: the next run clears the intent and invites normally.
  const failed = writes.length;
  const recovered = await sync();
  assert.equal(recovered.membership.invited, 1);
  assert.deepEqual(writes.slice(failed), ["POST /orgs/example-org/invitations"]);
  assert.equal((await grant502()).state, "owned");
  assert.equal((await grant502()).invitationId, 1202);
  // The write landed but the worker died before recording it: settled as owned, no new write.
  await db.githubGrant.update({
    where: {
      organization_providerUserId_scope: {
        organization: "example-org",
        providerUserId: "502",
        scope: "",
      },
    },
    data: { state: "applying", invitationId: null },
  });
  const landed = writes.length;
  const settled = await sync();
  assert.equal(writes.length, landed, "a landed write is not repeated");
  assert.equal(settled.membership.reviews, 0);
  assert.equal((await grant502()).state, "owned");
  assert.equal((await grant502()).invitationId, 1202, "the observed invitation is recorded");
  // Only GitHub state matching Keyway's own write is adopted; the rest waits for review.
  await db.githubGrant.update({
    where: {
      organization_providerUserId_scope: {
        organization: "example-org",
        providerUserId: "502",
        scope: "",
      },
    },
    data: { state: "applying" },
  });
  invitations.clear();
  orgMembers.add(502);
  adminMembers.add(502);
  const ambiguous = writes.length;
  const held = await sync();
  assert.equal(held.membership.reviews, 1);
  assert.equal(writes.length, ambiguous, "an org admin is never adopted or changed");
  assert.equal((await grant502()).state, "review");
  await sync();
  assert.equal((await grant502()).state, "review", "review persists while GitHub shows access");
  // An organization owner removes the member; the review clears and Keyway re-invites.
  orgMembers.delete(502);
  adminMembers.delete(502);
  const resumed = await sync();
  assert.equal(resumed.membership.invited, 1);
  assert.equal((await grant502()).state, "owned");
  console.log(
    "GitHub outbound sync: verified IDs, invitations, admin Team, original-member preservation, owned-only revocation, lease checks, interrupted-write recovery and review isolation passed.",
  );
} finally {
  await db.githubGrant.deleteMany();
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.auditEvent.deleteMany({
    where: { targetType: "github-identity", targetId: { in: ["501", "502"] } },
  });
  await db.$disconnect();
}
