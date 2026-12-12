// The access state built from cached parts is byte-identical to a full read after every kind
// of change, and only the parts a change feeds are read again.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { AccessPartsCache, readAccessContent } from "../src/features/gateway/access-state.ts";
import { guestDirectory } from "../src/features/gateway-guests/directory.ts";
import { directoryRoute } from "../src/features/app-directory/directory.ts";
import { createDb } from "../src/lib/db.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);

const identity = { fingerprint: "cache-test" };
const cache = new AccessPartsCache();
const counts = () => ({
  sessions: cache.sessions.reads,
  guests: cache.guests.reads,
  tokens: cache.tokens.reads,
  routes: cache.routes.reads,
  users: cache.userReads,
  key: cache.key.reads,
});
type Counts = ReturnType<typeof counts>;
const none: Counts = { sessions: 0, guests: 0, tokens: 0, routes: 0, users: 0, key: 0 };

/** Builds with the cache and without it, and returns which parts the cached build read. */
async function build(label: string, expected: Partial<Counts>) {
  const before = counts();
  const cached = await readAccessContent(db, identity, cache);
  const after = counts();
  const fresh = await readAccessContent(db, identity);
  assert.equal(canonicalJson(cached), canonicalJson(fresh), `${label}: same content`);
  const read = Object.fromEntries(
    Object.entries(after).map(([part, value]) => [part, value - before[part as keyof Counts]]),
  );
  assert.deepEqual(read, { ...none, ...expected }, `${label}: parts read`);
  return cached;
}

const kid = (n: number) => String(n).repeat(43);
const digest = () => createHash("sha256").update(randomUUID()).digest("hex");
const suffix = () => randomUUID().slice(0, 8);
async function signIn(userId: string, routeId: string) {
  const expiresAt = new Date(Date.now() + 600_000);
  const session = await db.session.create({
    data: { userId, tokenHash: randomUUID(), authMethod: "PASSKEY", expiresAt },
  });
  await db.gatewaySession.create({
    data: { tokenHash: digest(), userId, routeId, sessionId: session.id, expiresAt },
  });
}

try {
  const role = await db.role.create({ data: { key: `staff-${suffix()}`, label: "Staff" } });
  const app = await db.application.create({
    data: {
      slug: `cache-${suffix()}`,
      name: "Cache",
      category: "Test",
      type: "FORWARD_AUTH",
      url: "https://cache.apps.example.test/",
      enabled: true,
      roles: { create: [{ roleId: role.id }] },
    },
  });
  const route = await db.appRoute.create({
    data: {
      hostnameLabel: `cache-${suffix()}`,
      upstreamScheme: "http",
      upstreamHost: "10.20.0.46",
      upstreamPort: 5000,
      sourceAllowlist: [],
      applicationId: app.id,
      accessMode: "SIGN_IN",
      membersEnabled: true,
      externalsEnabled: true,
      memberRolesOnly: true,
    },
  });
  const user = (name: string) =>
    db.user.create({
      data: {
        username: `${name}-${suffix()}`,
        email: `${name}-${suffix()}@example.test`,
        displayName: name,
        status: "ACTIVE",
      },
    });
  const first = await user("first");
  await db.userRole.create({ data: { userId: first.id, roleId: role.id } });
  await signIn(first.id, route.id);
  const token = await db.accessToken.create({
    data: {
      tokenHash: digest(),
      prefix: "kw_test",
      name: "Test",
      kind: "PERSONAL",
      ownerId: first.id,
      routes: { create: [{ routeId: route.id }] },
    },
  });
  await db.gatewayIdentityKey.create({
    data: { kid: kid(1), publicJwk: {}, sealed: "sealed-1", sealedFor: identity.fingerprint },
  });

  const initial = await build("first build", {
    sessions: 1,
    guests: 1,
    tokens: 1,
    routes: 1,
    users: 1,
    key: 1,
  });
  assert.equal(initial.users.length, 1);
  assert.equal(initial.identityKey?.kid, kid(1));
  await build("nothing changed", {});

  await signIn(first.id, route.id);
  await build("another sign-in of a known account", { sessions: 1 });

  const second = await user("second");
  await signIn(second.id, route.id);
  const withSecond = await build("a new account signs in", { sessions: 1, users: 1 });
  assert.equal(withSecond.users.length, 2);

  await db.user.update({ where: { id: second.id }, data: { displayName: "Renamed" } });
  await build("an account renamed", { sessions: 1, users: 1 });

  await db.role.update({ where: { id: role.id }, data: { key: `${role.key}-renamed` } });
  await build("a role key renamed", { routes: 1, users: 1 });

  await db.accessToken.update({ where: { id: token.id }, data: { rateLimit: 30 } });
  await build("a token's rate limit", { tokens: 1 });

  // External people: their sessions, grants and names are the guests part.
  const person = await db.externalPerson.create({
    data: { email: `guest-${suffix()}@example.test`, displayName: "Guest" },
  });
  const grant = await db.externalGrant.create({
    data: {
      routeId: route.id,
      email: person.email,
      subject:
        "external:" +
        Array.from(randomBytes(26), (byte) => "abcdefghijklmnopqrstuvwxyz234567"[byte % 32]).join(
          "",
        ),
      personId: person.id,
      source: "LIST",
    },
  });
  const directory = guestDirectory({ available: true });
  const currentRoute = await directoryRoute(db, route.id);
  assert.ok(currentRoute);
  const options = { limit: 10, after: null, updatedSince: null };
  const guest = await directory.find(db, currentRoute, { email: person.email });
  assert.equal(guest?.kind, "external");
  assert.equal(guest?.sub, grant.subject);
  assert.equal(guest?.roles, undefined);
  assert.equal(guest?.lastSeenAt, null);
  assert.equal(
    await directory.find(db, { ...currentRoute, id: randomUUID() }, { sub: grant.subject }),
    null,
  );
  assert.deepEqual(await directory.list(db, currentRoute, options), [guest]);
  assert.deepEqual(
    await directory.list(db, currentRoute, { ...options, after: grant.subject }),
    [],
  );
  assert.deepEqual(
    await directory.list(db, { ...currentRoute, externalsEnabled: false }, options),
    [],
  );
  const portalSession = await db.externalPortalSession.create({
    data: {
      tokenHash: digest(),
      personId: person.id,
      persistent: false,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  await db.externalSession.create({
    data: {
      tokenHash: digest(),
      personId: person.id,
      routeId: route.id,
      grantId: grant.id,
      portalSessionId: portalSession.id,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const withGuest = await build("an external person signs in", { guests: 1 });
  assert.equal(withGuest.guests?.length ?? 0, 1);
  await db.externalPerson.update({ where: { id: person.id }, data: { displayName: "Renamed" } });
  await build("an external person renamed", { guests: 1 });

  await db.externalGrant.update({
    where: { id: grant.id },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  assert.deepEqual(await directory.list(db, currentRoute, options), []);
  assert.equal(await directory.find(db, currentRoute, { sub: grant.subject }), null);
  await db.appSubjectLink.create({
    data: { routeId: route.id, subject: grant.subject, lastSeenAt: new Date() },
  });
  const former = await directory.find(db, currentRoute, { sub: grant.subject });
  assert.equal(former?.status, "revoked");
  assert.equal(former?.canOpen, false);
  await db.appSubjectLink.update({
    where: { routeId_subject: { routeId: route.id, subject: grant.subject } },
    data: { lostAccessAt: new Date(Date.now() - 91 * 86400000) },
  });
  assert.equal(await directory.find(db, currentRoute, { sub: grant.subject }), null);
  const revoked = await build("a grant revoked", { guests: 1 });
  assert.deepEqual(revoked.guests, []);
  assert.ok(revoked.sessions.every((row) => row.kind === "member"));
  await db.user.update({ where: { id: first.id }, data: { status: "DISABLED" } });
  const disabled = await build("an account disabled", { sessions: 1, users: 1 });
  assert.deepEqual(
    disabled.users.map((row) => row.id),
    [second.id],
    "the owner of a token is left out once disabled",
  );

  await db.applicationRole.deleteMany({ where: { applicationId: app.id } });
  await build("an app's roles", { routes: 1 });

  await db.gatewayIdentityKey.update({ where: { kid: kid(1) }, data: { retiredAt: new Date() } });
  await db.gatewayIdentityKey.create({
    data: { kid: kid(2), publicJwk: {}, sealed: "sealed-2", sealedFor: identity.fingerprint },
  });
  assert.equal((await build("the key rotated", { key: 1 })).identityKey?.kid, kid(2));

  await db.user.update({ where: { id: first.id }, data: { status: "ACTIVE" } });
  await db.accessToken.update({ where: { id: token.id }, data: { revokedAt: new Date() } });
  await build("an account back, its token revoked", { sessions: 1, tokens: 1, users: 1 });

  await db.appRoute.delete({ where: { id: route.id } });
  const empty = await build("the route deleted", { sessions: 1, guests: 1, routes: 1, tokens: 1 });
  assert.deepEqual([empty.sessions, empty.routes, empty.users], [[], [], []]);
  console.log(`cached access state matched full reads; part reads ${JSON.stringify(counts())}`);
} finally {
  await db.$disconnect();
}
