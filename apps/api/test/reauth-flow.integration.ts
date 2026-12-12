import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { recoveryCodeHash } from "../src/lib/mfa.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run: scripts/test-integration.sh reauth-flow
const databaseUrl = testDatabaseUrl();
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Re-verification needs an empty isolated user database");

const origin = new URL(config.PUBLIC_ORIGIN).origin;
const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
const b64url = (value: Buffer | Uint8Array) => Buffer.from(value).toString("base64url");
const app = createApp({
  db,
  config,
});

/** A software authenticator: a P-256 key whose public half is stored as a COSE key. */
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  // {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
  return { id: b64url(Buffer.from(randomUUID())), cose, privateKey };
}

function assertion(key: { id: string; privateKey: KeyObject }, challenge: string, counter: number) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
  );
  const count = Buffer.alloc(4);
  count.writeUInt32BE(counter);
  // RP ID hash, flags UP|UV, signature counter.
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
    type: "public-key",
    response: {
      clientDataJSON: b64url(clientDataJSON),
      authenticatorData: b64url(authenticatorData),
      signature: b64url(signature),
    },
    clientExtensionResults: {},
  };
}

const suffix = randomUUID().slice(0, 8);
const newUser = (name: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@example.test`,
      displayName: name,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
const user = await newUser("reauth");
const other = await newUser("reauth-other");

try {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      verifiedAt: new Date(Date.now() - 3_600_000),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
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
  const verifiedAt = async () =>
    (await db.session.findUniqueOrThrow({ where: { id: session.id } })).verifiedAt.getTime();

  const mine = authenticator();
  const theirs = authenticator();
  for (const [owner, key] of [
    [user.id, mine],
    [other.id, theirs],
  ] as const)
    await db.passkeyCredential.create({
      data: {
        userId: owner,
        credentialId: key.id,
        publicKey: key.cose,
        counter: 0,
        transports: ["internal"],
        deviceType: "multiDevice",
        backedUp: true,
      },
    });

  // Case 1: the session is valid, but a sensitive action needs a recent verification.
  assert.equal((await call("/me")).status, 200);
  const blocked = await call("/me/passkeys/options", {});
  assert.equal(blocked.status, 403);
  assert.deepEqual(await blocked.json(), { error: "recent_login_required" });
  const status = await call("/me/reauth");
  assert.deepEqual(await status.json(), {
    recentUntil: null,
    passkey: true,
    email: user.email,
    emailCode: false,
    mfa: false,
    providers: [],
  });

  // Passkey: only this account's credentials are offered and accepted.
  const options = (await (await call("/me/reauth/passkey/options", {})).json()) as {
    challengeId: string;
    options: { challenge: string; allowCredentials: { id: string }[] };
  };
  assert.deepEqual(
    options.options.allowCredentials.map((item) => item.id),
    [mine.id],
  );
  const strength = async () =>
    (await db.session.findUniqueOrThrow({ where: { id: session.id } })).strongVerified;
  const before = await verifiedAt();
  const foreign = await call("/me/reauth/passkey/verify", {
    challengeId: options.challengeId,
    credential: assertion(theirs, options.options.challenge, 1),
  });
  assert.equal(foreign.status, 400, "another account's Passkey never re-verifies this one");
  assert.equal(await verifiedAt(), before);
  const tampered = assertion(mine, options.options.challenge, 1);
  tampered.response.signature = b64url(Buffer.alloc(70, 1));
  assert.equal(
    (
      await call("/me/reauth/passkey/verify", {
        challengeId: options.challengeId,
        credential: tampered,
      })
    ).status,
    400,
  );
  assert.equal(await verifiedAt(), before, "a failed proof changes nothing");

  const proof = assertion(mine, options.options.challenge, 1);
  const verified = await call("/me/reauth/passkey/verify", {
    challengeId: options.challengeId,
    credential: proof,
  });
  assert.equal(verified.status, 200);
  const outcome = (await verified.json()) as { userId: string; recentUntil: string };
  assert.equal(outcome.userId, user.id);
  assert.ok(Date.parse(outcome.recentUntil) > Date.now());
  assert.ok((await verifiedAt()) > before);
  assert.equal(await strength(), true);
  assert.equal(
    (await db.passkeyCredential.findUniqueOrThrow({ where: { credentialId: mine.id } })).counter,
    1,
  );
  assert.equal(
    await db.session.count({ where: { userId: user.id } }),
    1,
    "re-verification renews the current session; it never creates another",
  );
  assert.equal(
    (
      await call("/me/reauth/passkey/verify", {
        challengeId: options.challengeId,
        credential: proof,
      })
    ).status,
    400,
    "the challenge is one-use",
  );
  assert.equal((await call("/me/passkeys/options", {})).status, 200, "the action now proceeds");
  assert.equal(
    await db.auditEvent.count({ where: { actorId: user.id, action: "auth.reauth" } }),
    1,
  );

  // Any one method is enough (approved 2026-11-26): a recovery code alone, even with an
  // authenticator enrolled.
  const expire = () =>
    db.session.update({
      where: { id: session.id },
      data: { verifiedAt: new Date(Date.now() - 3_600_000) },
    });
  await expire();
  await db.totpCredential.create({
    data: { userId: user.id, secretCiphertext: "unused-in-this-check", confirmedAt: new Date() },
  });
  const recovery = "abcd-efgh";
  await db.recoveryCode.create({
    data: { userId: user.id, codeHash: recoveryCodeHash(config.OTP_SECRET, recovery) },
  });
  await expire();
  assert.equal(
    (await call("/me/reauth/mfa/verify", { totpCode: "123456", recoveryCode: recovery })).status,
    400,
    "exactly one of the two codes",
  );
  assert.deepEqual(
    await (await call("/me/reauth/mfa/verify", { recoveryCode: "zzzz-zzzz" })).json(),
    { error: "invalid_mfa_code" },
  );
  assert.ok((await verifiedAt()) < Date.now() - 3_000_000, "nothing renewed on failure");
  assert.equal((await call("/me/reauth/mfa/verify", { recoveryCode: recovery })).status, 200);
  assert.ok((await verifiedAt()) > Date.now() - 10_000);
  assert.equal(
    await strength(),
    false,
    "a recovery code cannot renew an earlier strong verification",
  );
  assert.equal(
    (await call("/me/reauth/mfa/verify", { recoveryCode: recovery })).status,
    400,
    "the recovery code is one-use",
  );
  // Six-digit codes alone are limited: five failures in fifteen minutes close the door.
  for (let i = 0; i < 3; i += 1)
    assert.equal((await call("/me/reauth/mfa/verify", { recoveryCode: "zzzz-zzzz" })).status, 400);
  assert.deepEqual(
    await (await call("/me/reauth/mfa/verify", { recoveryCode: "zzzz-zzzz" })).json(),
    { error: "too_many_attempts", retryAfter: 60 },
  );

  // Case 3: an ended session cannot be re-verified back to life.
  await db.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  const late = await db.passkeyChallenge.create({
    data: {
      userId: user.id,
      purpose: "REAUTHENTICATE",
      challenge: b64url(Buffer.from(randomUUID())),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const revoked = await call("/me/reauth/passkey/verify", {
    challengeId: late.id,
    credential: assertion(mine, late.challenge, 2),
  });
  assert.equal(revoked.status, 401);
  assert.deepEqual(await revoked.json(), { error: "unauthorized" });
  assert.equal((await call("/me/reauth")).status, 401);
  assert.equal(
    (await db.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt !== null,
    true,
  );

  process.stdout.write(
    "Re-verification: own Passkey only, one-use challenge and codes, any one method, limited code tries, no new or revived session.\n",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: { in: [user.id, other.id] } } });
  await db.passkeyChallenge.deleteMany({ where: { userId: { in: [user.id, other.id] } } });
  await db.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
  await db.$disconnect();
}
