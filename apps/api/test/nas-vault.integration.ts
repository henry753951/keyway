import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { nasMarker } from "../src/features/nas/accounts.ts";
import { linkedFingerprint } from "../src/features/nas/linked.ts";
import { reconcileNasUser } from "../src/features/nas/sync.ts";
import { REVEALS_PER_HOUR } from "../src/features/nas/vault.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Run: scripts/test-integration.sh nas-vault
const databaseUrl = testDatabaseUrl();
databaseUrl.search = "";
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "NAS vault check needs an empty isolated user database");

// An in-process loopback DSM with provisioned and explicitly linked accounts.
const directory = mkdtempSync(join(tmpdir(), "keyway-nas-vault-test-"));
let tlsKey: Buffer;
let cert: Buffer;
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      join(directory, "key.pem"),
      "-out",
      join(directory, "cert.pem"),
    ],
    { stdio: "ignore" },
  );
  tlsKey = readFileSync(join(directory, "key.pem"));
  cert = readFileSync(join(directory, "cert.pem"));
} finally {
  rmSync(directory, { recursive: true, force: true });
}
const remoteUsers = new Map<
  string,
  { name: string; uid: number; description: string; expired: string; email?: string }
>();
const groups = new Map([
  ["keyway_members", new Set<string>()],
  ["administrators", new Set<string>()],
]);
let passwordsSet = 0;
let afterPolicy: (() => void) | undefined;
// Never store the test password here. Record write targets and field names only.
const writes: {
  api: string | null;
  method: string | null;
  name: string | null;
  fields: string[];
}[] = [];
const dsm = createServer({ key: tlsKey, cert }, async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const form = new URLSearchParams(body);
  const api = form.get("api");
  const method = form.get("method");
  if (
    api !== "SYNO.API.Auth" &&
    method !== "get" &&
    method !== "list" &&
    method !== "evaluate" &&
    method !== "check"
  )
    writes.push({ api, method, name: form.get("name"), fields: [...form.keys()].sort() });
  const reply = (data: unknown = {}) => res.end(JSON.stringify({ success: true, data }));
  const fail = (code: number) => res.end(JSON.stringify({ success: false, error: { code } }));
  if (api === "SYNO.API.Auth") return reply(method === "login" ? { sid: "fake" } : {});
  if (api === "SYNO.Core.User.PasswordMeter") return reply({ score: 4, entropy: 120 });
  if (api === "SYNO.Core.User.PasswordPolicy") {
    afterPolicy?.();
    afterPolicy = undefined;
    return reply();
  }
  if (api === "SYNO.Core.User") {
    const remote = remoteUsers.get(form.get("name") ?? "");
    if (!remote) return fail(3106);
    if (method === "get") return reply({ users: [remote] });
    if (method === "set") {
      if (form.has("expired")) remote.expired = form.get("expired")!;
      if (form.has("password")) passwordsSet++;
      return reply();
    }
  }
  if (api === "SYNO.Core.Group.Member") {
    const group = groups.get(form.get("group")!);
    if (!group) return fail(9999);
    if (method === "list") return reply({ users: [...group].map((name) => ({ name })) });
    for (const name of JSON.parse(form.get("add_member")!) as string[]) group.add(name);
    for (const name of JSON.parse(form.get("remove_member")!) as string[]) group.delete(name);
    return reply({ errors: [] });
  }
  return fail(9999);
});
dsm.listen(0, "127.0.0.1");
await once(dsm, "listening");
const address = dsm.address();
assert.ok(address && typeof address !== "string");
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "local-integration-only-".repeat(2),
  NAS_SYNC_ENABLED: "true",
  NAS_API_ORIGIN: `https://127.0.0.1:${address.port}`,
  NAS_API_USERNAME: "fake",
  NAS_API_PASSWORD: "test-only-".repeat(5),
  NAS_API_CA_PEM: cert.toString(),
  NAS_API_SERVERNAME: "localhost",
});
const origin = config.PUBLIC_ORIGIN;
const rpID = new URL(origin).hostname;
const app = createApp({
  db,
  config,
  oauthProviders: new Map(),
});
const b64url = (value: Buffer | Uint8Array) => Buffer.from(value).toString("base64url");

/** A software authenticator: a P-256 key whose public half is stored as a COSE key. */
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  return { id: b64url(Buffer.from(randomUUID())), cose, privateKey, counter: 0 };
}
type Key = ReturnType<typeof authenticator>;
function assertion(key: { id: string; privateKey: KeyObject; counter: number }, challenge: string) {
  key.counter++;
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
  );
  const count = Buffer.alloc(4);
  count.writeUInt32BE(key.counter);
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
    clientExtensionResults: {} as Record<string, unknown>,
  };
}

const suffix = randomUUID().slice(0, 8);
const ids: string[] = [];
async function member(label: string, linked = false) {
  const user = await db.user.create({
    data: {
      username: `${label}-${suffix}`,
      email: `${label}-${suffix}@example.test`,
      displayName: label,
      status: "ACTIVE",
      activatedAt: new Date(),
      nasTier: "MEMBER",
      nasAccessUpdatedAt: new Date(0),
    },
  });
  ids.push(user.id);
  const username = linked ? `archive.${label}` : `kw_${label}_${randomUUID().slice(0, 8)}`;
  const uid = 9000 + ids.length;
  const remote = {
    name: username,
    uid,
    description: linked ? `Original directory record ${uid}` : nasMarker(config, user.id),
    expired: "normal",
    ...(linked ? { email: user.email } : {}),
  };
  remoteUsers.set(username, remote);
  if (linked) {
    groups.set("archive-readers", new Set([username]));
    groups.get("administrators")!.add(username);
  } else groups.get("keyway_members")!.add(username);
  await db.nasAccount.create({
    data: {
      userId: user.id,
      username,
      nasUid: uid,
      tier: "MEMBER",
      status: "ACTIVE",
      passwordSetAt: linked ? null : new Date(),
      linkedFingerprint: linked ? linkedFingerprint(config, user.id, remote) : null,
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const call = (path: string, body: unknown = {}, method = "POST") =>
    app.request(`/api/v1${path}`, {
      method,
      headers: {
        cookie: `${sessionCookieName(origin)}=${token}`,
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  return { user, call, remote };
}
async function addPasskey(userId: string, key: Key) {
  return db.passkeyCredential.create({
    data: {
      userId,
      credentialId: key.id,
      publicKey: key.cose,
      counter: 0,
      transports: ["internal"],
      deviceType: "multiDevice",
      backedUp: true,
    },
  });
}
const sealed = (byte: number) => ({
  ciphertext: b64url(Buffer.alloc(40, byte)),
  iv: b64url(Buffer.alloc(12, byte)),
  prfSalt: b64url(Buffer.alloc(32, byte)),
  wrappedKey: b64url(Buffer.alloc(48, byte)),
  wrapIv: b64url(Buffer.alloc(12, byte)),
});
async function expectError(response: Response, status: number, error: string) {
  assert.equal(response.status, status);
  const body = (await response.json()) as { error: string; retryAfter?: number };
  // A 429 also says when to retry (the API guard's one shape).
  if (status === 429) assert.ok(Number(body.retryAfter) >= 1);
  assert.equal(body.error, error);
}

async function checkLinkedAccount() {
  const linked = await member("linked", true);
  const userId = linked.user.id;
  const key = authenticator();
  const passkey = await addPasskey(userId, key);
  const account = () => db.nasAccount.findUniqueOrThrow({ where: { userId } });
  const initial = await account();
  const identity = structuredClone(linked.remote);
  const memberships = structuredClone(groups);
  const before = writes.length;
  const password = "Tr5!nQ2@sW8#yB7%kD3+";
  const strength = await linked.call("/me/nas/password-strength", { password });
  assert.equal(strength.status, 200);
  assert.deepEqual(await strength.json(), { score: 4, entropy: 120, acceptable: true });
  const options = await linked.call("/me/nas/password/vault/options");
  assert.equal(options.status, 200);
  const challenge = (await options.json()) as {
    challengeId: string;
    options: { challenge: string };
  };
  const changed = await linked.call(
    "/me/nas/password",
    {
      version: initial.version,
      password,
      vault: {
        challengeId: challenge.challengeId,
        credential: assertion(key, challenge.options.challenge),
        sealed: sealed(8),
      },
    },
    "PUT",
  );
  assert.equal(changed.status, 200);
  const updated = await account();
  assert.equal(updated.nasUid, identity.uid);
  assert.equal(updated.username, identity.name);
  assert.equal(updated.linkedFingerprint, linkedFingerprint(config, userId, identity));
  assert.equal(updated.version, initial.version + 1);
  assert.ok(updated.passwordSetAt);
  assert.deepEqual(writes.slice(before), [
    {
      api: "SYNO.Core.User",
      method: "set",
      name: identity.name,
      fields: ["api", "method", "name", "password", "version"],
    },
  ]);
  assert.deepEqual(linked.remote, identity);
  assert.deepEqual(groups, memberships);

  const wrap = await db.nasPasswordWrap.findFirstOrThrow({ where: { userId } });
  assert.equal(wrap.passkeyId, passkey.id);
  const revealOptions = await linked.call("/me/nas/password/reveal/options");
  assert.equal(revealOptions.status, 200);
  const issued = (await revealOptions.json()) as {
    challengeId: string;
    options: { challenge: string };
    salts: { credentialId: string; prfSalt: string }[];
  };
  assert.deepEqual(issued.salts, [{ credentialId: key.id, prfSalt: sealed(8).prfSalt }]);
  const copy = await linked.call("/me/nas/password/reveal", {
    challengeId: issued.challengeId,
    credential: assertion(key, issued.options.challenge),
  });
  assert.equal(copy.status, 200);
  assert.equal(copy.headers.get("cache-control"), "no-store");
  assert.deepEqual(await copy.json(), sealed(8));

  // A matching name alone never authorizes a password write, even for the verified owner.
  for (const { drift, duringPolicy } of [
    { drift: { uid: identity.uid + 100 }, duringPolicy: false },
    { drift: { description: "Different directory record" }, duringPolicy: false },
    // DSM writes by name. A replacement during the policy check must also be rejected.
    { drift: { uid: identity.uid + 200 }, duringPolicy: true },
  ]) {
    Object.assign(linked.remote, identity);
    if (duringPolicy) afterPolicy = () => Object.assign(linked.remote, drift);
    else Object.assign(linked.remote, drift);
    await expectError(
      await linked.call(
        "/me/nas/password",
        {
          version: updated.version,
          password: "Fg9!bT6#sW8@dK7%rP5+",
        },
        "PUT",
      ),
      503,
      "nas_account_not_owned",
    );
    assert.equal(writes.length, before + 1);
    assert.deepEqual(groups, memberships);
    assert.deepEqual(linked.remote, { ...identity, ...drift });
    assert.equal((await account()).version, updated.version);
    assert.deepEqual(await db.nasPasswordWrap.findFirstOrThrow({ where: { userId } }), wrap);
  }
  Object.assign(linked.remote, identity);
}

try {
  const owner = await member("vault");
  const other = await member("vaultother");
  const mine = authenticator();
  const theirs = authenticator();
  const ownerPasskey = await addPasskey(owner.user.id, mine);
  await addPasskey(other.user.id, theirs);
  const version = async () =>
    (await db.nasAccount.findUniqueOrThrow({ where: { userId: owner.user.id } })).version;
  async function store(key: Key, byte: number, expected?: number) {
    const options = await owner.call("/me/nas/password/vault/options");
    assert.equal(options.status, 200);
    const { challengeId, options: request } = (await options.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    return owner.call(
      "/me/nas/password/vault",
      {
        challengeId,
        credential: assertion(key, request.challenge),
        version: expected ?? (await version()),
        sealed: sealed(byte),
      },
      "PUT",
    );
  }

  // Writing needs a verified assertion by the owner's own Passkey, for the current password.
  await expectError(await store(theirs, 1), 400, "invalid_credential");
  await expectError(await store(mine, 1, (await version()) + 1), 409, "nas_version_conflict");
  {
    const options = (await (await owner.call("/me/nas/password/vault/options")).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const leaked = assertion(mine, options.options.challenge);
    leaked.clientExtensionResults = { prf: { results: { first: b64url(Buffer.alloc(32)) } } };
    await expectError(
      await owner.call(
        "/me/nas/password/vault",
        {
          challengeId: options.challengeId,
          credential: leaked,
          version: await version(),
          sealed: sealed(1),
        },
        "PUT",
      ),
      400,
      "prf_output_sent",
    );
  }
  assert.equal(await db.nasPasswordVault.count(), 0);
  assert.equal((await store(mine, 1)).status, 200);
  const wrap = await db.nasPasswordWrap.findFirstOrThrow({ where: { userId: owner.user.id } });
  assert.equal(wrap.passkeyId, ownerPasskey.id);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: owner.user.id, action: "nas.password.vault", outcome: "success" },
    }),
    1,
  );

  // Another account never reads it: it has no vault of its own and the owner's Passkey is not its.
  await expectError(
    await other.call("/me/nas/password/reveal/options"),
    404,
    "nas_password_not_stored",
  );
  const forged = await db.passkeyChallenge.create({
    data: {
      userId: other.user.id,
      purpose: "NAS_REVEAL",
      challenge: b64url(Buffer.from(randomUUID())),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  await expectError(
    await other.call("/me/nas/password/reveal", {
      challengeId: forged.id,
      credential: assertion(mine, forged.challenge),
    }),
    400,
    "invalid_credential",
  );

  // Reading needs a fresh assertion; the response carries only ciphertext and is not cached.
  const reveal = async () => {
    const options = await owner.call("/me/nas/password/reveal/options");
    if (options.status !== 200) return { options };
    const issued = (await options.json()) as {
      challengeId: string;
      options: { challenge: string; allowCredentials: { id: string }[] };
      salts: { credentialId: string; prfSalt: string }[];
    };
    return { options, issued };
  };
  const first = await reveal();
  assert.ok(first.issued);
  assert.deepEqual(
    first.issued.options.allowCredentials.map((credential) => credential.id),
    [mine.id],
  );
  assert.deepEqual(first.issued.salts, [{ credentialId: mine.id, prfSalt: sealed(1).prfSalt }]);
  await expectError(
    await owner.call("/me/nas/password/reveal", {
      challengeId: first.issued.challengeId,
      credential: assertion(theirs, first.issued.options.challenge),
    }),
    400,
    "invalid_credential",
  );
  const answer = assertion(mine, first.issued.options.challenge);
  const revealed = await owner.call("/me/nas/password/reveal", {
    challengeId: first.issued.challengeId,
    credential: answer,
  });
  assert.equal(revealed.status, 200);
  assert.equal(revealed.headers.get("cache-control"), "no-store");
  assert.deepEqual(await revealed.json(), sealed(1));
  await expectError(
    await owner.call("/me/nas/password/reveal", {
      challengeId: first.issued.challengeId,
      credential: assertion(mine, first.issued.options.challenge),
    }),
    400,
    "invalid_credential",
  );
  const audits = await db.auditEvent.findMany({
    where: { actorId: owner.user.id, action: "nas.password.reveal" },
  });
  assert.equal(audits.length, 1);
  assert.equal(audits[0]!.outcome, "success");
  assert.equal(audits[0]!.targetId, ownerPasskey.id);
  assert.equal(audits[0]!.detail, null);

  // At most REVEALS_PER_HOUR reveal challenges per hour.
  for (let issued = 1; issued < REVEALS_PER_HOUR; issued++)
    assert.equal((await reveal()).options.status, 200);
  await expectError((await reveal()).options, 429, "rate_limited");
  await db.passkeyChallenge.deleteMany({ where: { userId: owner.user.id } });
  process.stdout.write(
    "NAS vault: owner-only verified writes and reads, PRF output refused, audit, no-store and rate limit passed.\n",
  );

  // A password change through Keyway removes the stale copy.
  const changed = await owner.call(
    "/me/nas/password",
    { version: await version(), password: "Zq7!mK2#rT9@wX4%pL6+" },
    "PUT",
  );
  assert.equal(changed.status, 200);
  assert.equal(passwordsSet, 1);
  assert.equal(await db.nasPasswordVault.count({ where: { userId: owner.user.id } }), 0);
  await expectError(
    await owner.call("/me/nas/password/reveal/options"),
    404,
    "nas_password_not_stored",
  );

  // One Passkey prompt (signing UX, 2026-12-03): the PRF assertion that seals the new copy goes
  // with the password change and is also its re-check, so an older session needs nothing else.
  await db.session.updateMany({
    where: { userId: owner.user.id },
    data: { verifiedAt: new Date(Date.now() - 3_600_000) },
  });
  await expectError(
    await owner.call(
      "/me/nas/password",
      { version: await version(), password: "Hv3!nQ8#sW5@yB1%kD7+" },
      "PUT",
    ),
    403,
    "recent_login_required",
  );
  {
    const options = (await (await owner.call("/me/nas/password/vault/options")).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    // Another account's Passkey is not a re-check of this one.
    await expectError(
      await owner.call(
        "/me/nas/password",
        {
          version: await version(),
          password: "Hv3!nQ8#sW5@yB1%kD7+",
          vault: {
            challengeId: options.challengeId,
            credential: assertion(theirs, options.options.challenge),
            sealed: sealed(4),
          },
        },
        "PUT",
      ),
      400,
      "invalid_credential",
    );
    const before = passwordsSet;
    const changedWithVault = await owner.call(
      "/me/nas/password",
      {
        version: await version(),
        password: "Hv3!nQ8#sW5@yB1%kD7+",
        vault: {
          challengeId: options.challengeId,
          credential: assertion(mine, options.options.challenge),
          sealed: sealed(4),
        },
      },
      "PUT",
    );
    assert.equal(changedWithVault.status, 200);
    assert.equal(passwordsSet, before + 1);
    const stored = await db.nasPasswordWrap.findFirstOrThrow({ where: { userId: owner.user.id } });
    assert.equal(stored.passkeyId, ownerPasskey.id);
    const session = await db.session.findFirstOrThrow({ where: { userId: owner.user.id } });
    assert.ok(
      Date.now() - session.verifiedAt.getTime() < 60_000,
      "the assertion renewed the session",
    );
    assert.equal(
      await db.auditEvent.count({
        where: { actorId: owner.user.id, action: "auth.reauth", outcome: "success" },
      }),
      1,
    );
    // The same assertion cannot be used twice.
    await expectError(
      await owner.call(
        "/me/nas/password",
        {
          version: await version(),
          password: "Hv3!nQ8#sW5@yB1%kD7+",
          vault: {
            challengeId: options.challengeId,
            credential: assertion(mine, options.options.challenge),
            sealed: sealed(4),
          },
        },
        "PUT",
      ),
      400,
      "invalid_credential",
    );
  }
  process.stdout.write("NAS password change: one Passkey seals the copy and is the re-check.\n");

  // Removing the only wrapping Passkey removes the copy nothing can open any more.
  assert.equal((await store(mine, 2)).status, 200);
  const spare = authenticator();
  await addPasskey(owner.user.id, spare);
  const revoked = await owner.call(`/me/passkeys/${ownerPasskey.id}/revoke`);
  assert.equal(revoked.status, 200);
  assert.equal(await db.nasPasswordWrap.count({ where: { userId: owner.user.id } }), 0);
  assert.equal(await db.nasPasswordVault.count({ where: { userId: owner.user.id } }), 0);

  // Disabling NAS access removes it as well.
  assert.equal((await store(spare, 3)).status, 200);
  await db.user.update({
    where: { id: owner.user.id },
    data: { nasTier: null, nasAccessUpdatedAt: new Date() },
  });
  await reconcileNasUser(db, config, owner.user.id);
  assert.equal(
    (await db.nasAccount.findUniqueOrThrow({ where: { userId: owner.user.id } })).status,
    "DISABLED",
  );
  assert.equal(await db.nasPasswordVault.count({ where: { userId: owner.user.id } }), 0);
  await expectError(await owner.call("/me/nas/password/reveal/options"), 404, "not_found");
  process.stdout.write(
    "NAS vault cleared on Keyway password change, wrapping Passkey removal and NAS disable.\n",
  );
  await checkLinkedAccount();
  process.stdout.write(
    "Linked NAS password: verified UID, original permissions, Passkey vault and drift rejection passed.\n",
  );
} finally {
  try {
    await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await db.passkeyChallenge.deleteMany({ where: { userId: { in: ids } } });
    await db.nasAccount.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  } finally {
    await db.$disconnect();
    dsm.closeAllConnections();
    dsm.close();
    tlsKey.fill(0);
  }
}
