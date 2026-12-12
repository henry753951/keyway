import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import {
  RECENT_SIGN_IN_MS,
  sessionCookieName,
  sessionDigest,
  sessionToken,
} from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
const config = readConfig({ ...process.env, DATABASE_URL: url.href });
const app = createApp({ db, config });
const prefix = "step-" + randomUUID().slice(0, 8);
const adminId = randomUUID();
const recoveringId = randomUUID();
const memberId = randomUUID();
const proposedAdmin = {
  username: prefix + "-new",
  email: prefix + "-new@example.test",
  displayName: "Proposed administrator",
  roles: ["admin"],
  sendEmail: false,
};
const changeRole = { roles: ["admin", "member"], expectedRoles: ["member"] };
const reset = { reason: "Test recovery" };
const userPath = "users/" + memberId;

async function browser(strength: "weak" | "stale" | "strong") {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: adminId,
      tokenHash: sessionDigest(token),
      authMethod: strength === "weak" ? "EMAIL" : "PASSKEY",
      // The weak session relies on the same default as pre-migration rows.
      ...(strength === "weak" ? {} : { strongVerified: true }),
      verifiedAt: new Date(Date.now() - (strength === "stale" ? RECENT_SIGN_IN_MS + 60_000 : 0)),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  assert.equal(session.strongVerified, strength !== "weak");
  return (method: string, path: string, body: object) =>
    app.request("/api/v1/admin/" + path, {
      method,
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
}

async function refused(response: Response, error: string, status = 403) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}

try {
  assert.equal(await db.user.count(), 0, "Last-admin checks require an isolated empty database");
  assert.equal(RECENT_SIGN_IN_MS, 300_000);
  for (const key of ["admin", "member"])
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  for (const [id, name, role] of [
    [adminId, "owner", "admin"],
    [recoveringId, "recovering", "admin"],
    [memberId, "member", "member"],
  ] as const) {
    const username = prefix + "-" + name;
    await db.user.create({
      data: {
        id,
        username,
        email: username + "@example.test",
        displayName: name,
        status: "ACTIVE",
        activatedAt: new Date(),
        mfaRecoveryRequired: id === recoveringId,
        roles: { create: { role: { connect: { key: role } } } },
      },
    });
  }
  await db.passkeyCredential.create({
    data: {
      userId: adminId,
      credentialId: prefix + "-credential",
      publicKey: Buffer.from("test-only"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  const weak = await browser("weak");
  const stale = await browser("stale");
  const strong = await browser("strong");
  for (const [call, error] of [
    [weak, "strong_factor_required"],
    [stale, "recent_login_required"],
  ] as const) {
    await refused(await call("POST", "roles", { name: prefix }), error);
    await refused(await call("POST", "users", proposedAdmin), error);
    await refused(await call("PATCH", userPath, { status: "DISABLED" }), error);
    await refused(await call("PATCH", userPath, changeRole), error);
    await refused(await call("POST", userPath + "/mfa/reset", reset), error);
  }
  assert.equal(await db.role.count({ where: { team: true, label: prefix } }), 0);
  assert.equal(await db.user.count({ where: { username: proposedAdmin.username } }), 0);
  const member = await db.user.findUniqueOrThrow({
    where: { id: memberId },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(member.status, "ACTIVE");
  assert.equal(member.mfaRecoveryRequired, false);
  assert.deepEqual(
    member.roles.map((row) => row.role.key),
    ["member"],
  );

  // An active account in forced recovery cannot keep the console available.
  const self = "users/" + adminId;
  await refused(await strong("POST", self + "/mfa/reset", reset), "last_admin", 409);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: adminId } })).mfaRecoveryRequired,
    false,
  );
  assert.equal(await db.session.count({ where: { userId: adminId, revokedAt: null } }), 3);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: adminId, action: "admin.mfa.reset", outcome: "success" },
    }),
    0,
  );

  // The same administrator can make these changes after a strong, recent verification.
  assert.equal((await strong("POST", "roles", { name: prefix })).status, 201);
  assert.equal((await strong("POST", "users", proposedAdmin)).status, 201);
  assert.equal((await strong("PATCH", userPath, changeRole)).status, 200);
  assert.equal((await strong("PATCH", userPath, { status: "DISABLED" })).status, 200);
  assert.equal((await strong("PATCH", userPath, { status: "ACTIVE" })).status, 200);
  assert.equal((await strong("POST", userPath + "/mfa/reset", reset)).status, 200);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: memberId } })).mfaRecoveryRequired,
    true,
  );
  // Pending and recovering administrators together still cannot replace the last usable one.
  await refused(await strong("POST", self + "/mfa/reset", reset), "last_admin", 409);
  process.stdout.write(
    "Administrator writes require recent strong verification and preserve a usable administrator.\n",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: adminId } });
  await db.role.deleteMany({ where: { team: true, label: prefix } });
  await db.user.deleteMany({
    where: {
      OR: [{ id: { in: [adminId, recoveringId, memberId] } }, { username: proposedAdmin.username }],
    },
  });
  await db.$disconnect();
}
