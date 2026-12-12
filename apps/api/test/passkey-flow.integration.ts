import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import {
  finalizePasskeyLogin,
  finalizePasskeyRegistration,
} from "../src/features/auth/passkey-flow.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(
  await db.user.count(),
  0,
  "Passkey integration requires an empty isolated user database",
);
const authChallengeIds: string[] = [];
let otherUserId: string | undefined;
const suffix = randomUUID().slice(0, 8);
const user = await db.user.create({
  data: {
    username: `passkey-flow-${suffix}`,
    email: `passkey-flow-${suffix}@example.test`,
    displayName: "Passkey Flow Test",
    status: "ACTIVE",
    activatedAt: new Date(),
  },
});

try {
  const rawSessionToken = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(rawSessionToken),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const registration = await db.passkeyChallenge.create({
    data: {
      userId: user.id,
      purpose: "REGISTER",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const credential = {
    id: `passkey-flow-${suffix}`,
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
    transports: ["internal"],
    deviceType: "singleDevice",
    backedUp: false,
    aaguid: null,
  };
  const register = () =>
    finalizePasskeyRegistration(db, {
      challengeId: registration.id,
      sessionId: session.id,
      userId: user.id,
      credential,
    });

  await db.session.update({
    where: { id: session.id },
    data: { verifiedAt: new Date(Date.now() - 600_000) },
  });
  assert.equal(await register(), null, "stale sessions cannot complete Passkey registration");
  assert.equal(
    (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: registration.id } })).consumedAt,
    null,
  );
  assert.equal(await db.passkeyCredential.count({ where: { userId: user.id } }), 0);
  await db.session.update({ where: { id: session.id }, data: { verifiedAt: new Date() } });

  await db.$executeRaw`ALTER TABLE "PasskeyCredential" ADD CONSTRAINT passkey_flow_test_failure CHECK ("credentialId" NOT LIKE 'passkey-flow-%')`;
  try {
    await assert.rejects(register(), "credential write failure must roll back challenge use");
    assert.equal(
      (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: registration.id } })).consumedAt,
      null,
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "PasskeyCredential" DROP CONSTRAINT IF EXISTS passkey_flow_test_failure`;
  }
  assert.ok(await register());
  assert.equal(await register(), null, "registration challenge is one-use");
  assert.equal(
    await db.auditEvent.count({ where: { actorId: user.id, action: "passkey.register" } }),
    1,
  );
  const saved = await db.passkeyCredential.findUniqueOrThrow({
    where: { credentialId: credential.id },
  });
  const otherUser = await db.user.create({
    data: {
      username: `passkey-other-${suffix}`,
      email: `passkey-other-${suffix}@example.test`,
      displayName: "Other Passkey Test",
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  otherUserId = otherUser.id;
  const otherCredential = await db.passkeyCredential.create({
    data: {
      userId: otherUser.id,
      credentialId: `other-${suffix}`,
      publicKey: credential.publicKey,
      counter: 0,
      transports: credential.transports,
      deviceType: credential.deviceType,
      backedUp: credential.backedUp,
    },
  });
  const app = createApp({ db, config });
  const list = await app.request("/api/v1/me/passkeys", {
    headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}` },
  });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "private, no-store");
  const listed: unknown = await list.json();
  // Credentials from before names and AAGUIDs were stored list as unnamed, unknown source.
  assert.deepEqual(listed, [
    {
      id: saved.id,
      nickname: null,
      provider: null,
      deviceType: saved.deviceType,
      backedUp: saved.backedUp,
      createdAt: saved.createdAt.toISOString(),
      lastUsedAt: null,
    },
  ]);
  assert.equal((await app.request("/api/v1/me/passkeys")).status, 401);

  // A reported AAGUID is shown as its provider; the AAGUID itself is not returned.
  await db.passkeyCredential.update({
    where: { id: saved.id },
    data: { aaguid: "08987058-cadc-4b81-b6e1-30de50dcbe96" },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}`;
  const withProvider: unknown = await (
    await app.request("/api/v1/me/passkeys", { headers: { cookie } })
  ).json();
  assert.deepEqual((withProvider as { provider: unknown }[])[0]?.provider, {
    name: "Windows Hello",
    kind: "platform",
  });
  assert.ok(!JSON.stringify(withProvider).includes("08987058"));

  const rename = (id: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/v1/me/passkeys/${id}`, {
      method: "PATCH",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  // Naming needs the owner's session but not a recent sign-in (this session is not recent).
  await db.session.update({
    where: { id: session.id },
    data: { verifiedAt: new Date(Date.now() - 600_000) },
  });
  const renamed = await rename(saved.id, { nickname: "  工作用 Windows  " });
  assert.equal(renamed.status, 200);
  assert.equal(((await renamed.json()) as { nickname: string }).nickname, "工作用 Windows");
  assert.equal((await rename(otherCredential.id, { nickname: "不是我的" })).status, 404);
  assert.equal(
    (await db.passkeyCredential.findUniqueOrThrow({ where: { id: otherCredential.id } })).nickname,
    null,
    "another account's Passkey is never renamed",
  );
  assert.equal((await rename(saved.id, { nickname: "x" }, { cookie: "" })).status, 401);
  assert.equal(
    (await rename(saved.id, { nickname: "x" }, { origin: "https://untrusted.example" })).status,
    403,
  );
  for (const nickname of ["   ", "a".repeat(41), "bad\u0007name", 42])
    assert.equal((await rename(saved.id, { nickname })).status, 400, `rejects ${nickname}`);
  assert.equal((await rename(saved.id, { nickname: "測".repeat(40) })).status, 200);
  const cleared = await rename(saved.id, { nickname: null });
  assert.equal(((await cleared.json()) as { nickname: null }).nickname, null);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: user.id, action: "passkey.rename", targetId: saved.id },
    }),
    3,
  );
  await db.session.update({ where: { id: session.id }, data: { verifiedAt: new Date() } });

  const login = await db.passkeyChallenge.create({
    data: {
      purpose: "AUTHENTICATE",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  authChallengeIds.push(login.id);
  const tokenHash = sessionDigest(sessionToken());
  const signIn = (challengeId: string, oldCounter = 0) =>
    finalizePasskeyLogin(db, {
      challengeId,
      credentialId: saved.id,
      userId: user.id,
      oldCounter,
      newCounter: 1,
      tokenHash,
      expiresAt: new Date(Date.now() + 600_000),
      userAgent: null,
      ipAddress: null,
    });

  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT passkey_flow_test_failure CHECK ("authMethod" <> 'PASSKEY') NOT VALID`;
  try {
    await assert.rejects(signIn(login.id), "session failure must roll back challenge and counter");
    assert.equal(
      (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: login.id } })).consumedAt,
      null,
    );
    assert.equal(
      (await db.passkeyCredential.findUniqueOrThrow({ where: { id: saved.id } })).counter,
      0,
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS passkey_flow_test_failure`;
  }
  assert.equal(await signIn(login.id), true);
  assert.equal(await signIn(login.id), false, "authentication challenge is one-use");
  assert.equal(await db.session.count({ where: { userId: user.id, authMethod: "PASSKEY" } }), 1);

  const stale = await db.passkeyChallenge.create({
    data: {
      purpose: "AUTHENTICATE",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  authChallengeIds.push(stale.id);
  assert.equal(await signIn(stale.id), false, "stale authenticator counter must not sign in");
  assert.equal(
    (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: stale.id } })).consumedAt,
    null,
  );

  const recent = await db.passkeyChallenge.count({
    where: { purpose: "AUTHENTICATE", createdAt: { gt: new Date(Date.now() - 60_000) } },
  });
  assert.ok(recent < 999, "isolated test database must have room below the minute limit");
  const fillerIds = Array.from({ length: 999 - recent }, () => randomUUID());
  authChallengeIds.push(...fillerIds);
  await db.passkeyChallenge.createMany({
    data: fillerIds.map((id) => ({
      id,
      purpose: "AUTHENTICATE",
      challenge: id,
      expiresAt: new Date(Date.now() + 120_000),
    })),
  });
  const options = () =>
    app.request("/api/v1/auth/passkey/options", {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN },
    });
  const responses = await Promise.all(Array.from({ length: 8 }, () => options()));
  for (const response of responses.filter((item) => item.status === 200)) {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "challengeId" in body &&
      typeof body.challengeId === "string"
    )
      authChallengeIds.push(body.challengeId);
  }
  assert.equal(responses.filter((response) => response.status === 200).length, 1);
  assert.equal(responses.filter((response) => response.status === 429).length, 7);
  assert.equal(
    await db.passkeyChallenge.count({
      where: { purpose: "AUTHENTICATE", createdAt: { gt: new Date(Date.now() - 60_000) } },
    }),
    1000,
  );
  const revokePath = (id: string) => `/api/v1/me/passkeys/${id}/revoke`;
  const revoke = (id: string, origin = config.PUBLIC_ORIGIN) =>
    app.request(revokePath(id), {
      method: "POST",
      headers: {
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}`,
        origin,
      },
    });
  assert.equal((await revoke(saved.id, "https://untrusted.example")).status, 403);
  assert.equal(
    (
      await app.request(revokePath(saved.id), {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN },
      })
    ).status,
    401,
  );
  assert.equal((await revoke(otherCredential.id)).status, 404);
  // The only sign-in method stays; with a second Passkey the first can go.
  const only = await revoke(saved.id);
  assert.equal(only.status, 403);
  assert.deepEqual(await only.json(), { error: "last_sign_in_method" });
  await db.passkeyCredential.create({
    data: {
      userId: user.id,
      credentialId: `passkey-flow-spare-${saved.id}`,
      publicKey: new Uint8Array([4, 5, 6]),
      counter: 0,
      transports: ["internal"],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  assert.equal((await revoke(saved.id)).status, 200);
  assert.equal((await revoke(saved.id)).status, 404);
  assert.equal(await db.passkeyCredential.count({ where: { id: saved.id } }), 0);
  assert.equal(await db.passkeyCredential.count({ where: { id: otherCredential.id } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: user.id, action: "passkey.revoke", targetId: saved.id },
    }),
    1,
  );
  assert.equal(
    (
      await app.request("/api/v1/me/passkeys", {
        headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}` },
      })
    ).status,
    200,
    "credential removal must not silently revoke existing sessions",
  );
  await db.user.update({ where: { id: user.id }, data: { mfaRecoveryRequired: true } });
  await db.session.update({
    where: { id: session.id },
    data: { recoveryOnly: true, verifiedAt: new Date() },
  });
  const headers = {
    cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + rawSessionToken,
    origin: config.PUBLIC_ORIGIN,
    "content-type": "application/json",
  };
  const recoveryOptions = () =>
    app.request("/api/v1/me/passkeys/options", { method: "POST", headers, body: "{}" });
  const response = await recoveryOptions();
  assert.equal(response.status, 200);
  const { challengeId } = (await response.json()) as { challengeId: string };
  assert.ok(
    await finalizePasskeyRegistration(db, {
      challengeId,
      sessionId: session.id,
      userId: user.id,
      credential: { ...credential, id: randomUUID() },
    }),
  );
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).mfaRecoveryRequired,
    false,
  );
  assert.equal((await recoveryOptions()).status, 401);
  assert.equal((await app.request("/api/v1/me/passkeys", { headers })).status, 401);
  assert.equal(
    await db.session.count({
      where: { userId: user.id, revokedAt: null, id: { not: session.id } },
    }),
    0,
  );
  assert.equal(
    await db.auditEvent.count({ where: { actorId: user.id, action: "mfa.recovery.complete" } }),
    1,
  );
  process.stdout.write(
    "Passkey rollback, replay, counter, issue limit, and owned revocation verified.\n",
  );
} finally {
  await db.passkeyChallenge.deleteMany({ where: { id: { in: authChallengeIds } } });
  await db.auditEvent.deleteMany({ where: { actorId: user.id } });
  if (otherUserId) await db.user.delete({ where: { id: otherUserId } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
