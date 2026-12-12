import { testDatabaseUrl } from "./test-database.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { eligibleDevices } from "../src/features/auth/device-approval/requests.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const app = createApp({ db, config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 8);
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const HOUR = 3_600_000;

async function account(label: string) {
  return db.user.create({
    data: {
      username: `${label}-${suffix}`,
      email: `${label}-${suffix}@example.test`,
      displayName: label,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      deviceApprovalSignIn: true,
    },
  });
}

async function device(
  userId: string,
  options: {
    verifiedAgoMs?: number;
    recoveryOnly?: boolean;
    revoked?: boolean;
    userAgent?: string;
  } = {},
) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      strongVerified: true,
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
      verifiedAt: new Date(Date.now() - (options.verifiedAgoMs ?? 0)),
      recoveryOnly: options.recoveryOnly ?? false,
      revokedAt: options.revoked ? new Date() : null,
      userAgent: options.userAgent ?? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    },
  });
  return { session, cookie: `${cookieName}=${token}` };
}

const put = (sessionId: string, cookie: string, accepts: boolean) =>
  app.request(`/api/v1/me/sessions/${sessionId}/sign-in-requests`, {
    method: "PUT",
    headers: {
      cookie,
      origin,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
    },
    body: JSON.stringify({ accepts }),
  });
const accepts = async (id: string) =>
  (await db.session.findUniqueOrThrow({ where: { id } })).acceptsSignInRequests;

const user = await account("dev");
const other = await account("someone");
const laptop = await device(user.id);
const phone = await device(user.id);
const stale = await device(user.id, { verifiedAgoMs: 2 * HOUR });
const recovery = await device(user.id, { recoveryOnly: true });
const ended = await device(user.id, { revoked: true });
const theirs = await device(other.id);
// The phone could be asked: it has a push subscription and signed in just now.
await db.pushSubscription.create({
  data: {
    userId: user.id,
    sessionId: phone.session.id,
    endpoint: `https://push.example.test/${randomUUID()}`,
    p256dh: "p",
    auth: "a",
    label: "phone",
  },
});
const phoneAsked = async () =>
  (await db.$transaction((tx) => eligibleDevices(tx, user.id, new Date()))).push.some(
    (entry) => entry.sessionId === phone.session.id,
  );

try {
  assert.equal(await phoneAsked(), true, "the phone is asked while it accepts requests");
  // 登入裝置 lists each device's switch; a recovery-only sign-in can never approve (null).
  const listed = (await (
    await app.request("/api/v1/me/sessions", {
      headers: { cookie: laptop.cookie, origin, "x-requested-with": "XMLHttpRequest" },
    })
  ).json()) as { id: string; acceptsSignInRequests: boolean | null }[];
  const shown = new Map(listed.map((row) => [row.id, row.acceptsSignInRequests]));
  assert.equal(shown.get(phone.session.id), true);
  assert.equal(shown.get(recovery.session.id), null);
  assert.ok(!shown.has(ended.session.id));

  // Off for another device: at once, without a new identity check (even from a stale session).
  const off = await put(phone.session.id, stale.cookie, false);
  assert.equal(off.status, 200);
  assert.deepEqual(await off.json(), { accepts: false });
  assert.equal(await accepts(phone.session.id), false);
  assert.equal(await phoneAsked(), false, "a device switched off is never asked");
  const audit = await db.auditEvent.findFirstOrThrow({
    where: { action: "session.sign_in_requests", targetId: phone.session.id },
  });
  assert.deepEqual(audit.detail, { accepts: false, from: "other_device" });
  // On for another device widens who can approve: it needs a recent identity check.
  const refused = await put(phone.session.id, stale.cookie, true);
  assert.equal(refused.status, 403);
  assert.equal(((await refused.json()) as { error: string }).error, "recent_login_required");
  assert.equal(await accepts(phone.session.id), false);
  assert.equal((await put(phone.session.id, laptop.cookie, true)).status, 200);
  assert.equal(await accepts(phone.session.id), true);
  assert.equal(await phoneAsked(), true);

  // A device's own switch stays free both ways (the on-device 這台接收登入請求).
  assert.equal((await put(stale.session.id, stale.cookie, false)).status, 200);
  assert.equal((await put(stale.session.id, stale.cookie, true)).status, 200);
  assert.equal(await accepts(stale.session.id), true);

  // Only one's own live sessions that can approve: someone else's, ended or recovery-only is 404.
  assert.equal((await put(theirs.session.id, laptop.cookie, false)).status, 404);
  assert.equal(await accepts(theirs.session.id), true, "another account's device is untouched");
  assert.equal((await put(ended.session.id, laptop.cookie, false)).status, 404);
  assert.equal((await put(recovery.session.id, laptop.cookie, false)).status, 404);
  assert.equal((await put(randomUUID(), laptop.cookie, false)).status, 404);
  // Signed out: 401.
  assert.equal((await put(phone.session.id, "", false)).status, 401);

  // The literal /current route still means this device.
  const current = await app.request("/api/v1/me/sessions/current/sign-in-requests", {
    method: "PUT",
    headers: {
      cookie: laptop.cookie,
      origin,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
    },
    body: JSON.stringify({ accepts: false }),
  });
  assert.equal(current.status, 200);
  assert.equal(await accepts(laptop.session.id), false);

  console.log("sign-in request devices: all checks passed");
} finally {
  await db.user.deleteMany({ where: { email: { endsWith: `${suffix}@example.test` } } });
  await db.$disconnect();
}
