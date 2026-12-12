import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import type { OAuthProvider, ProviderKey } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
assert.equal(await db.user.count(), 0, "Sign-in removal requires an empty isolated database");
const suffix = randomUUID();
const user = await db.user.create({
  data: {
    username: suffix,
    email: `${suffix}@example.test`,
    displayName: "Removal Test",
    status: "ACTIVE",
  },
});
let otherUserId: string | undefined;
try {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const createPasskey = (userId = user.id) =>
    db.passkeyCredential.create({
      data: {
        userId,
        credentialId: randomUUID(),
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
        transports: ["internal"],
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
  const createIdentity = () =>
    db.externalIdentity.create({
      data: {
        userId: user.id,
        provider: "GITHUB",
        providerUserId: suffix,
        username: "removal-test",
      },
    });
  const github: OAuthProvider = {
    key: "github",
    async authorizationUrl() {
      throw new Error("No provider request in removal tests");
    },
    async profileFromCallback() {
      throw new Error("No provider request in removal tests");
    },
  };
  const app = (oauthProviders: Map<ProviderKey, OAuthProvider>) =>
    createApp({
      db,
      config,
      oauthProviders,
    });
  const enabled = app(new Map([["github", github]]));
  const disabled = app(new Map());
  const post = (server: ReturnType<typeof createApp>, path: string) =>
    server.request(`/api/v1/me/${path}`, {
      method: "POST",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      },
    });
  const revoke = (server: ReturnType<typeof createApp>, id: string) =>
    post(server, `passkeys/${id}/revoke`);
  const unlink = (server: ReturnType<typeof createApp>) => post(server, "identities/github/unlink");
  let passkey = await createPasskey();
  await createIdentity();
  await db.totpCredential.create({
    data: { userId: user.id, secretCiphertext: "unused-test-seed", confirmedAt: new Date() },
  });
  await db.recoveryCode.create({ data: { userId: user.id, codeHash: "unused-test-code" } });
  const blocked = await revoke(disabled, passkey.id);
  assert.equal(
    blocked.status,
    403,
    "disabled OAuth, TOTP and recovery codes are not primary alternatives",
  );
  assert.deepEqual(await blocked.json(), { error: "last_sign_in_method" });
  assert.equal(blocked.headers.get("cache-control"), "private, no-store");
  assert.equal((await revoke(disabled, randomUUID())).status, 404);
  const other = await db.user.create({
    data: {
      username: `other-${suffix}`,
      email: `other-${suffix}@example.test`,
      displayName: "Other",
      status: "ACTIVE",
    },
  });
  otherUserId = other.id;
  const foreign = await createPasskey(other.id);
  assert.equal(
    (await revoke(disabled, foreign.id)).status,
    404,
    "ownership is checked before lockout errors",
  );
  assert.equal(
    (await unlink(disabled)).status,
    200,
    "an unusable identity can be removed when a Passkey remains",
  );
  assert.equal((await unlink(disabled)).status, 404);
  await createIdentity();
  assert.equal(
    (await revoke(enabled, passkey.id)).status,
    200,
    "configured OAuth can preserve sign-in",
  );
  assert.equal(
    (await unlink(enabled)).status,
    403,
    "the final configured identity cannot be removed",
  );
  assert.equal(
    (await unlink(disabled)).status,
    200,
    "removing an already unusable identity does not remove a sign-in method",
  );
  await createIdentity();
  passkey = await createPasskey();
  await db.$executeRaw`ALTER TABLE "AuditEvent" ADD CONSTRAINT sign_in_removal_failure CHECK ("action" NOT IN ('identity.unlink', 'passkey.revoke')) NOT VALID`;
  try {
    assert.equal((await unlink(enabled)).status, 500, "audit failure rolls back removal");
    assert.equal(await db.externalIdentity.count({ where: { userId: user.id } }), 1);
  } finally {
    await db.$executeRaw`ALTER TABLE "AuditEvent" DROP CONSTRAINT IF EXISTS sign_in_removal_failure`;
  }
  const auditsBefore = await db.auditEvent.count({ where: { actorId: user.id } });
  const concurrent = await Promise.all([revoke(enabled, passkey.id), unlink(enabled)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 403]);
  assert.equal(
    (await db.passkeyCredential.count({ where: { userId: user.id } })) +
      (await db.externalIdentity.count({ where: { userId: user.id } })),
    1,
    "concurrent requests of different types preserve one primary method",
  );
  assert.equal(await db.auditEvent.count({ where: { actorId: user.id } }), auditsBefore + 1);
  if (await db.externalIdentity.count({ where: { userId: user.id } })) {
    await createPasskey();
    assert.equal((await unlink(enabled)).status, 200);
  }
  await createPasskey();
  const twoPasskeys = await db.passkeyCredential.findMany({ where: { userId: user.id } });
  assert.equal(twoPasskeys.length, 2);
  const twoRevocations = await Promise.all(
    twoPasskeys.map((credential) => revoke(enabled, credential.id)),
  );
  assert.deepEqual(twoRevocations.map((response) => response.status).sort(), [200, 403]);
  assert.equal(await db.passkeyCredential.count({ where: { userId: user.id } }), 1);
  // Without mail configured, a known email address is no fallback: the last method stays.
  await db.user.update({ where: { id: user.id }, data: { activatedAt: new Date() } });
  const remainingPasskey = await db.passkeyCredential.findFirst({ where: { userId: user.id } });
  assert.equal(
    (await (remainingPasskey ? revoke(enabled, remainingPasskey.id) : unlink(enabled))).status,
    403,
    "an email address does not replace the last sign-in method",
  );
  assert.equal(
    (await db.passkeyCredential.count({ where: { userId: user.id } })) +
      (await db.externalIdentity.count({ where: { userId: user.id } })),
    1,
  );
  // With mail configured, an email code also signs in, so the last one may go.
  const withMail = createApp({
    db,
    config,
    oauthProviders: new Map([["github", github]]),
    mailer: { async send() {} },
  });
  const lastPasskey = await db.passkeyCredential.findFirst({ where: { userId: user.id } });
  assert.equal(
    (await (lastPasskey ? revoke(withMail, lastPasskey.id) : unlink(withMail))).status,
    200,
    "email sign-in replaces the last Passkey or linked account",
  );
  assert.equal(
    (await db.passkeyCredential.count({ where: { userId: user.id } })) +
      (await db.externalIdentity.count({ where: { userId: user.id } })),
    0,
  );
  assert.equal(
    (
      await enabled.request("/api/v1/me", {
        headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` },
      })
    ).status,
    200,
    "removal retains the current session",
  );
  assert.equal(await db.passkeyCredential.count({ where: { userId: other.id } }), 1);
  console.log(
    "Sign-in removal: ownership, last method, configured providers, rollback and concurrency passed",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: user.id } });
  await db.user.deleteMany({
    where: { id: { in: [user.id, ...(otherUserId ? [otherUserId] : [])] } },
  });
  await db.$disconnect();
}
