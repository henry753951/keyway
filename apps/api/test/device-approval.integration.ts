import { testDatabaseUrl } from "./test-database.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import type { PushPayload } from "../src/features/notifications/web-push.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
const b64url = (value: Buffer | Uint8Array) => Buffer.from(value).toString("base64url");

const pushes: { endpoint: string; payload: PushPayload; ttl: number | undefined }[] = [];
const mails: string[] = [];
const app = createApp({
  db,
  config,
  mailer: {
    async send({ to }) {
      mails.push(to);
    },
  },
  sendPush: async (target, payload, options) => {
    pushes.push({ endpoint: target.endpoint, payload, ttl: options?.ttlSeconds });
    return "sent";
  },
});

function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  return { id: b64url(Buffer.from(randomUUID())), cose, privateKey };
}
function assertion(key: { id: string; privateKey: KeyObject }, challenge: string, counter: number) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
  );
  const count = Buffer.alloc(4);
  count.writeUInt32BE(counter);
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(rpID).digest(),
    Buffer.from([0x05]),
    count,
  ]);
  const signature = sign(
    "sha256",
    Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]),
    key.privateKey,
  );
  return {
    id: key.id,
    rawId: key.id,
    type: "public-key" as const,
    response: {
      clientDataJSON: b64url(clientDataJSON),
      authenticatorData: b64url(authenticatorData),
      signature: b64url(signature),
    },
    clientExtensionResults: {},
  };
}

// Rate-limit buckets live in the database now: start each run with this flow's budgets fresh.
await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "signin-approval-" } } });

const suffix = randomUUID().slice(0, 8);
const newUser = (name: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@example.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });

/** A signed-in device of `userId`; `push` gives it a subscription, `live` a visible dashboard. */
async function device(userId: string, options: { push?: boolean; live?: boolean } = {}) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      strongVerified: true,
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
      expiresAt: new Date(Date.now() + 86_400_000),
      streamSeenAt: options.live ? new Date() : null,
    },
  });
  const endpoint = `https://push.example.test/${randomUUID()}`;
  if (options.push)
    await db.pushSubscription.create({
      data: { userId, endpoint, p256dh: "p", auth: "a", label: "test", sessionId: session.id },
    });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  const call = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    app.request(`/api/v1${path}`, {
      method,
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { session, endpoint, call };
}

/** A new browser: keeps its sign-in cookie between calls. */
function browser(ip = "203.0.113.7") {
  let cookie = "";
  const request = async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const response = await app.request(`/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        origin,
        "x-forwarded-for": ip,
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/131.0 Safari/537.36",
        ...(cookie ? { cookie } : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return response;
  };
  return {
    request,
    get cookie() {
      return cookie;
    },
    /** The email step; with `ask`, then 用其他裝置核准. */
    async start(identity: string, ask = true) {
      const began = Date.now();
      const response = await request("/auth/sign-in/start", { body: { identity } });
      const ms = Date.now() - began;
      const body = (await response.json()) as Started;
      if (!ask || response.status !== 200) return { response, ms, askMs: 0, body };
      const asked = await this.ask(body.requestId);
      return { response, ms, askMs: asked.ms, asked: asked.response, body };
    },
    async ask(id: string) {
      const began = Date.now();
      const response = await request(`/auth/sign-in/requests/${id}/devices`, { body: {} });
      return { response, ms: Date.now() - began };
    },
    async mail(id: string) {
      return request(`/auth/sign-in/requests/${id}/email`, { body: {} });
    },
    async state(id: string) {
      const response = await request(`/auth/sign-in/requests/${id}?wait=0`);
      return { status: response.status, body: (await response.json()) as { state?: string } };
    },
  };
}
type Started = { requestId: string; number: number; expiresAt: string };

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
/** Lets the next start pass the per-account cooldown. */
const age = (userId: string) =>
  db.signInRequest.updateMany({
    where: { userId },
    data: { askedAt: new Date(Date.now() - 2 * 3_600_000) },
  });
const closedFor = (id: string) =>
  pushes.filter((push) => push.payload.kind === "sign_in_closed" && push.payload.requestId === id);

const alice = await newUser("alice");
const bob = await newUser("bob"); // no devices
const phone = await device(alice.id, { push: true });
const laptop = await device(alice.id);
const key = authenticator();
await db.passkeyCredential.create({
  data: {
    userId: alice.id,
    credentialId: key.id,
    publicKey: key.cose,
    counter: 0,
    transports: ["internal"],
    deviceType: "multiDevice",
    backedUp: true,
  },
});
let counter = 1;

try {
  assert.equal(alice.deviceApprovalSignIn, false);
  assert.deepEqual(await (await laptop.call("/me/security/device-approval")).json(), {
    enabled: false,
    thisDevice: true,
  });
  assert.equal(
    (await laptop.call("/me/security/device-approval", { enabled: true }, "PUT")).status,
    200,
  );
  await laptop.call("/me/sign-in-requests");
  assert.ok(
    (await db.session.findUniqueOrThrow({ where: { id: laptop.session.id } })).streamSeenAt,
  );
  // ── The email step asks nobody and mails nothing: the browser chooses next ──
  const chooser = browser();
  const chosen = await chooser.start(alice.username, false);
  await settle();
  assert.equal(chosen.response.status, 200);
  assert.deepEqual(mails, [], "no code before 寄送驗證碼");
  assert.equal(pushes.length, 0, "no prompt before 用其他裝置核准");
  assert.equal(
    (await db.signInRequest.findUniqueOrThrow({ where: { id: chosen.body.requestId } })).reach,
    "none",
  );
  assert.deepEqual(
    ((await (await laptop.call("/me/sign-in-requests")).json()) as { requests: [] }).requests,
    [],
    "an unasked request is not shown to the devices",
  );
  // Another browser cannot ask for this one.
  assert.equal((await browser().ask(chosen.body.requestId)).response.status, 404);
  // 寄送驗證碼 first: the code goes out and the request can no longer ask the devices.
  assert.equal((await chooser.mail(chosen.body.requestId)).status, 200);
  await settle();
  assert.deepEqual(mails, [alice.email]);
  assert.equal((await chooser.ask(chosen.body.requestId)).response.status, 200);
  await settle();
  assert.equal(pushes.length, 0, "after the code, 用其他裝置核准 asks nobody");
  // 重新寄送 later still works within the 15 minutes (past the account's own cooldown) …
  await db.emailChallenge.updateMany({
    where: { userId: alice.id },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
  assert.equal((await chooser.mail(chosen.body.requestId)).status, 200);
  await settle();
  assert.deepEqual(mails, [alice.email, alice.email], "重新寄送 mails again");
  // … but not after them.
  await db.emailChallenge.updateMany({
    where: { userId: alice.id },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
  await db.signInRequest.update({
    where: { id: chosen.body.requestId },
    data: { createdAt: new Date(Date.now() - 16 * 60_000) },
  });
  assert.equal((await chooser.mail(chosen.body.requestId)).status, 200);
  await settle();
  assert.equal(mails.length, 2, "an old request mails nothing");
  await db.emailChallenge.updateMany({
    where: { userId: alice.id },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
  mails.length = 0;

  // ── Identical answers: unknown identity, account without devices, account with devices ──
  const unknown = await browser().start(`nobody-${suffix}`);
  const noDevice = await browser().start(bob.username);
  const withDevice = await browser().start(alice.username);
  for (const started of [unknown, noDevice, withDevice]) {
    assert.equal(started.response.status, 200);
    assert.deepEqual(Object.keys(started.body).sort(), ["expiresAt", "number", "requestId"]);
    assert.ok(started.body.number >= 10 && started.body.number <= 99);
    assert.ok(started.ms >= 440, `start answered in ${started.ms} ms`);
    assert.ok(started.askMs >= 440, `用其他裝置核准 answered in ${started.askMs} ms`);
    assert.equal(started.asked?.status, 200);
    assert.deepEqual(Object.keys((await started.asked!.json()) as object), ["expiresAt"]);
    assert.match(started.response.headers.get("set-cookie") ?? "", /keyway_signin=.+HttpOnly/i);
  }
  await settle();
  assert.deepEqual(mails, [bob.email], "only the account without devices gets the code");
  // Every asked request lives as long, decoys included, so how it ends tells nothing.
  const lifetimes = await db.signInRequest.findMany({
    where: { id: { in: [unknown, noDevice, withDevice].map((started) => started.body.requestId) } },
    select: { expiresAt: true, createdAt: true },
  });
  for (const row of lifetimes)
    assert.ok(Math.abs(row.expiresAt.getTime() - Date.now() - 120_000) < 10_000);
  const unknownRow = await db.signInRequest.findUniqueOrThrow({
    where: { id: unknown.body.requestId },
  });
  assert.equal(unknownRow.userId, null);
  assert.equal(unknownRow.reach, "none");

  // ── Approval ──
  const asked = pushes.filter((push) => push.payload.requestId === withDevice.body.requestId);
  assert.equal(asked.length, 1, "the phone with push is asked");
  assert.equal(asked[0]!.endpoint, phone.endpoint);
  assert.equal(asked[0]!.payload.kind, "sign_in_request");
  assert.equal(asked[0]!.payload.tag, `sign-in:${withDevice.body.requestId}`);
  assert.equal(asked[0]!.ttl, 120);
  assert.ok(!asked[0]!.payload.body.includes(String(withDevice.body.number)));

  const listed = (await (await laptop.call("/me/sign-in-requests")).json()) as {
    requests: { id: string; choices: number[]; device: string }[];
  };
  assert.equal(listed.requests.length, 1, "an open laptop sees the request in the app");
  assert.equal(listed.requests[0]!.id, withDevice.body.requestId);
  assert.ok(listed.requests[0]!.choices.includes(withDevice.body.number));
  assert.equal(listed.requests[0]!.choices.length, 3);
  assert.equal(listed.requests[0]!.device, "Chrome · macOS");

  // A browser that did not start it cannot read it.
  assert.equal((await browser().state(withDevice.body.requestId)).status, 404);

  const approve = async (who: typeof laptop, id: string, number: number) => {
    const options = await who.call(`/me/sign-in-requests/${id}/options`, { number });
    if (options.status !== 200) return options;
    const { challengeId, options: webauthn } = (await options.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    return who.call(`/me/sign-in-requests/${id}/approve`, {
      number,
      challengeId,
      credential: assertion(key, webauthn.challenge, counter++),
    });
  };
  // The requester's own browser object, to keep its cookie.
  const requester = browser();
  await age(alice.id);
  const started = await requester.start(alice.username);
  const id = started.body.requestId;
  assert.equal((await requester.state(id)).body.state, "pending");
  assert.equal((await approve(laptop, id, started.body.number)).status, 200);
  await settle();
  assert.equal(closedFor(id).length, 1, "the phone's prompt is closed");
  assert.equal(closedFor(id)[0]!.endpoint, phone.endpoint);
  assert.equal(closedFor(id)[0]!.payload.tag, `sign-in:${id}`);
  assert.deepEqual(
    ((await (await laptop.call("/me/sign-in-requests")).json()) as { requests: [] }).requests,
    [],
  );
  const signIns = await Promise.all([
    requester.request(`/auth/sign-in/requests/${id}?wait=0`),
    requester.request(`/auth/sign-in/requests/${id}?wait=0`),
  ]);
  assert.deepEqual(signIns.map((r) => r.status).sort(), [200, 404]);
  const signedIn = signIns.find((r) => r.status === 200)!;
  assert.equal(signedIn.status, 200);
  const signedInBody = (await signedIn.json()) as { state: string; user: { id: string } };
  assert.equal(signedInBody.state, "approved");
  assert.equal(signedInBody.user.id, alice.id);
  assert.match(signedIn.headers.get("set-cookie") ?? "", /keyway_session(?:_dev)?=/);
  const newSession = await db.session.findFirstOrThrow({
    where: { userId: alice.id, authMethod: "DEVICE" },
  });
  assert.equal(newSession.strongVerified, false);
  assert.equal(newSession.approvedBy, "Safari · iOS");
  assert.equal((await requester.state(id)).status, 404, "an approval signs in once");
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "auth.device_approval.approve", targetId: id },
    }),
  );
  const announced = await db.notification.findFirst({
    where: { recipientId: alice.id, topic: "security.new_sign_in", subjectId: newSession.id },
  });
  assert.ok(announced, "an approved sign-in is announced");
  assert.deepEqual(
    [...announced.originSessionIds].sort(),
    [laptop.session.id, newSession.id].sort(),
    "but not pushed to the approving device or the new one",
  );

  // A sign-in cannot be picked up after its approving session is revoked or the request expires.
  for (const reason of ["revoked", "expired"]) {
    await age(alice.id);
    const pending = browser();
    const { body } = await pending.start(alice.username);
    const temporary = await device(alice.id, { live: true });
    assert.equal((await approve(temporary, body.requestId, body.number)).status, 200);
    if (reason === "revoked") {
      await db.session.update({
        where: { id: temporary.session.id },
        data: { revokedAt: new Date() },
      });
      assert.equal((await pending.state(body.requestId)).status, 404);
    } else {
      await db.signInRequest.update({
        where: { id: body.requestId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      assert.equal((await pending.state(body.requestId)).body.state, "expired");
    }
    await db.session.delete({ where: { id: temporary.session.id } });
    assert.equal(await db.session.count({ where: { userId: alice.id, authMethod: "DEVICE" } }), 1);
  }

  // ── Deny, on a device that was pushed the request itself ──
  const tablet = await device(alice.id, { push: true, live: true });
  await age(alice.id);
  const denied = browser();
  const denyStart = await denied.start(alice.username);
  await settle();
  assert.equal(
    pushes.filter((push) => push.payload.requestId === denyStart.body.requestId).length,
    2,
    "the phone and the tablet are asked",
  );
  assert.equal(
    (await tablet.call(`/me/sign-in-requests/${denyStart.body.requestId}/deny`, {})).status,
    200,
  );
  assert.equal((await denied.state(denyStart.body.requestId)).body.state, "denied");
  await settle();
  assert.deepEqual(
    closedFor(denyStart.body.requestId).map((push) => push.endpoint),
    [phone.endpoint],
    "the tablet closes its own notification; only the phone gets the closing push",
  );
  await db.session.delete({ where: { id: tablet.session.id } });
  await db.pushSubscription.deleteMany({ where: { endpoint: tablet.endpoint } });

  // ── Wrong number ends the request ──
  await age(alice.id);
  const wrong = browser();
  const wrongStart = await wrong.start(alice.username);
  const other = listedChoice(
    (await (await laptop.call(`/me/sign-in-requests/${wrongStart.body.requestId}`)).json()) as {
      choices: number[];
    },
    wrongStart.body.number,
  );
  const mismatch = await laptop.call(`/me/sign-in-requests/${wrongStart.body.requestId}/options`, {
    number: other,
  });
  assert.equal(mismatch.status, 409);
  assert.equal(((await mismatch.json()) as { error: string }).error, "mismatch");
  assert.equal((await wrong.state(wrongStart.body.requestId)).body.state, "mismatch");
  assert.equal(
    (await approve(laptop, wrongStart.body.requestId, wrongStart.body.number)).status,
    409,
    "the right number after a wrong one does nothing",
  );
  await settle();
  assert.equal(closedFor(wrongStart.body.requestId).length, 1);

  // ── Timeout ──
  await age(alice.id);
  const late = browser();
  const lateStart = await late.start(alice.username);
  await db.signInRequest.update({
    where: { id: lateStart.body.requestId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await late.state(lateStart.body.requestId)).body.state, "expired");
  await settle();
  assert.equal(closedFor(lateStart.body.requestId).length, 1, "an expired prompt is closed");
  assert.equal(
    (await approve(laptop, lateStart.body.requestId, lateStart.body.number)).status,
    409,
  );

  // ── A newer request replaces the open one; 改寄驗證碼 closes the prompts and mails ──
  await age(alice.id);
  const first = await browser().start(alice.username);
  await age(alice.id);
  const second = browser();
  const secondStart = await second.start(alice.username);
  await settle();
  assert.equal(
    (await db.signInRequest.findUniqueOrThrow({ where: { id: first.body.requestId } })).state,
    "CANCELLED",
  );
  assert.equal(closedFor(first.body.requestId).length, 1);
  mails.length = 0;
  assert.equal(
    (
      await second.request(`/auth/sign-in/requests/${secondStart.body.requestId}/email`, {
        body: {},
      })
    ).status,
    200,
  );
  await settle();
  assert.equal((await second.state(secondStart.body.requestId)).body.state, "cancelled");
  assert.equal(closedFor(secondStart.body.requestId).length, 1);
  assert.deepEqual(mails, [alice.email]);

  // ── Opted-out device and account setting ──
  await db.session.update({
    where: { id: phone.session.id },
    data: { acceptsSignInRequests: false },
  });
  await age(alice.id);
  const optedOut = await browser().start(alice.username);
  await settle();
  const optedOutRow = await db.signInRequest.findUniqueOrThrow({
    where: { id: optedOut.body.requestId },
  });
  assert.equal((await phone.call(`/me/sign-in-requests/${optedOut.body.requestId}`)).status, 404);
  assert.equal(
    (await phone.call(`/me/sign-in-requests/${optedOut.body.requestId}/deny`, {})).status,
    404,
  );
  assert.equal(optedOutRow.reach, "in_app", "only the open laptop is asked");
  assert.equal(
    pushes.filter((push) => push.payload.requestId === optedOut.body.requestId).length,
    0,
  );
  await db.session.update({
    where: { id: phone.session.id },
    data: { acceptsSignInRequests: true },
  });

  await db.session.update({
    where: { id: laptop.session.id },
    data: { verifiedAt: new Date(Date.now() - 3_600_000) },
  });
  assert.equal(
    (await laptop.call("/me/security/device-approval", { enabled: false }, "PUT")).status,
    403,
    "turning it off needs a recent sign-in",
  );
  await db.session.update({ where: { id: laptop.session.id }, data: { verifiedAt: new Date() } });
  assert.equal(
    (await laptop.call("/me/security/device-approval", { enabled: false }, "PUT")).status,
    200,
  );
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "account.device_approval", actorId: alice.id },
    }),
  );
  await age(alice.id);
  // The email code has its own one-minute cooldown; the code mailed above would block it.
  await db.emailChallenge.updateMany({
    where: { userId: alice.id },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });
  mails.length = 0;
  const off = await browser().start(alice.username);
  await settle();
  assert.equal(
    (await db.signInRequest.findUniqueOrThrow({ where: { id: off.body.requestId } })).reach,
    "none",
  );
  assert.deepEqual(mails, [alice.email], "with the setting off, the code is mailed");
  await db.user.update({ where: { id: alice.id }, data: { deviceApprovalSignIn: true } });

  // ── Per-account limit: past five an hour, sign-in falls back to the email code ──
  await db.signInRequest.deleteMany({ where: { userId: alice.id } });
  await db.signInRequest.createMany({
    data: Array.from({ length: 5 }, (_, index) => ({
      userId: alice.id,
      nonceHash: "x".repeat(64),
      number: 42,
      choices: [42, 43, 44],
      reach: "push",
      state: "EXPIRED" as const,
      expiresAt: new Date(),
      askedAt: new Date(Date.now() - 60_000 * (index + 2)),
    })),
  });
  const limited = await browser().start(alice.username);
  await settle();
  assert.equal(limited.response.status, 200);
  assert.equal(
    (await db.signInRequest.findUniqueOrThrow({ where: { id: limited.body.requestId } })).reach,
    "none",
  );
  assert.equal(
    pushes.filter((push) => push.payload.requestId === limited.body.requestId).length,
    0,
  );

  // Exercise the last hit in this isolated database without making a burst of requests.
  await db.rateLimitBucket.updateMany({
    where: { key: { startsWith: "signin-approval-start:" } },
    data: { count: 30 },
  });
  assert.equal((await browser().start(alice.username)).response.status, 429);

  // A prompt sent once cannot be renewed by another click, even for a decoy.
  await db.rateLimitBucket.deleteMany({});
  forgetKnownLimits(db);
  for (const identity of [alice.username, `missing-${suffix}`]) {
    const tab = browser();
    const { body } = await tab.start(identity);
    const before = await db.signInRequest.findUniqueOrThrow({ where: { id: body.requestId } });
    assert.equal((await tab.ask(body.requestId)).response.status, 200);
    const after = await db.signInRequest.findUniqueOrThrow({ where: { id: body.requestId } });
    assert.deepEqual(before.expiresAt, after.expiresAt);
    assert.ok(before.askedAt);
  }

  console.log("device approval: all checks passed");
} finally {
  await db.user.deleteMany({ where: { id: { in: [alice.id, bob.id] } } });
  await db.signInRequest.deleteMany({ where: { userId: null } });
  await db.$disconnect();
}

function listedChoice(view: { choices: number[] }, right: number): number {
  return view.choices.find((value) => value !== right)!;
}
