// Signing out ends the sign-in this browser holds, forgets the pushes it registered, and clears
// the half-finished authenticator step's cookie. Revoking a device or all devices forgets theirs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { mfaCookieName } from "../src/features/auth/sign-in.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const app = createApp({ db, config });
const suffix = randomUUID().slice(0, 8);

async function person(label: string) {
  return db.user.create({
    data: {
      username: `signout-${label}-${suffix}`,
      email: `signout-${label}-${suffix}@example.test`,
      displayName: `Sign out ${label}`,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
}

async function sessionFor(userId: string) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { token, id: session.id };
}

async function pushFor(userId: string, sessionId: string, label: string) {
  return db.pushSubscription.create({
    data: {
      userId,
      sessionId,
      endpoint: `https://push.example.test/${label}-${randomUUID()}`,
      p256dh: "p256dh",
      auth: "auth",
      label,
    },
  });
}

const cookie = (token: string) => `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
const exists = async (id: string) =>
  (await db.pushSubscription.findUnique({ where: { id }, select: { id: true } })) !== null;

try {
  const owner = await person("owner");
  const current = await sessionFor(owner.id);
  const secondary = await sessionFor(owner.id);
  const ownPhone = await pushFor(owner.id, current.id, "own-phone");
  const laptop = await pushFor(owner.id, secondary.id, "laptop");

  // Sign out: this browser's sign-in ends, its pushes are forgotten, the other device keeps its.
  const logout = await app.request("/api/v1/auth/logout", {
    method: "POST",
    headers: { origin: config.PUBLIC_ORIGIN, cookie: cookie(current.token) },
  });
  assert.equal(logout.status, 200);
  const cleared = logout.headers.get("set-cookie") ?? "";
  assert.match(
    cleared,
    new RegExp(`${mfaCookieName(config.PUBLIC_ORIGIN)}=`),
    "the MFA cookie is cleared",
  );
  assert.equal(
    (await db.session.findUniqueOrThrow({ where: { id: current.id } })).revokedAt !== null,
    true,
    "the browser's sign-in ended",
  );
  assert.equal(await exists(ownPhone.id), false, "this browser stops getting pushes");
  assert.equal(await exists(laptop.id), true, "the other device keeps its subscription");
  assert.equal(
    (await db.session.findUniqueOrThrow({ where: { id: secondary.id } })).revokedAt,
    null,
    "another sign-in of the account is not ended",
  );
  const audited = await db.auditEvent.findFirst({
    where: { action: "auth.logout", targetId: current.id },
  });
  assert.ok(audited, "the sign-out is audited");

  // Revoking one device forgets its pushes.
  const third = await sessionFor(owner.id);
  const tablet = await pushFor(owner.id, third.id, "tablet");
  const revoke = await app.request(`/api/v1/me/sessions/${third.id}/revoke`, {
    method: "POST",
    headers: { origin: config.PUBLIC_ORIGIN, cookie: cookie(secondary.token) },
  });
  assert.equal(revoke.status, 200);
  assert.equal(await exists(tablet.id), false, "a revoked device stops getting pushes");
  assert.equal(await exists(laptop.id), true);

  // Revoking all: every sign-in ends and every device's pushes go with them.
  const fourth = await sessionFor(owner.id);
  const watch = await pushFor(owner.id, fourth.id, "watch");
  const all = await app.request("/api/v1/me/sessions/revoke-all", {
    method: "POST",
    headers: { origin: config.PUBLIC_ORIGIN, cookie: cookie(fourth.token) },
  });
  assert.equal(all.status, 200);
  assert.equal(await exists(watch.id), false);
  assert.equal(await exists(laptop.id), false, "the other device too");
  console.log("sign-out ends the browser's sign-in and forgets its pushes");
} finally {
  await db.$disconnect();
}
