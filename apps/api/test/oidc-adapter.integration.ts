import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { errors } from "oidc-provider";
import { oidcAdapter } from "../src/idp/oidc-adapter.ts";
import { createDb } from "../src/lib/db.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "OIDC adapter check requires an empty isolated database");
assert.equal(await db.oidcArtifact.count(), 0, "OIDC adapter check requires no prior artifacts");
const adapter = oidcAdapter(db, randomBytes(32));
const id = randomUUID();
const expiringId = randomUUID();
const ids = [id, expiringId];
try {
  for (const kind of ["AuthorizationCode", "RefreshToken"]) {
    const store = adapter(kind);
    await store.upsert(
      id,
      { grantId: id, accountId: "synthetic-account", confidential: "test-payload" },
      60,
    );
    const row = await db.oidcArtifact.findUniqueOrThrow({ where: { kind_id: { kind, id } } });
    assert.equal(Buffer.from(row.ciphertext).includes(Buffer.from("test-payload")), false);
    assert.equal((await store.find(id))?.accountId, "synthetic-account");
    // Both operations start with the same valid artifact; PostgreSQL must allow one winner.
    const results = await Promise.allSettled([store.consume(id), store.consume(id)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const failure = results.find((result) => result.status === "rejected");
    assert.ok(failure?.status === "rejected" && failure.reason instanceof errors.InvalidGrant);
    assert.equal(failure.reason.error, "invalid_grant");
    assert.equal(typeof (await store.find(id))?.consumed, "number");
    await assert.rejects(store.consume(id), errors.InvalidGrant);
    assert.ok(
      (await db.oidcArtifact.findUniqueOrThrow({ where: { kind_id: { kind, id } } })).consumedAt,
    );
  }
  const codes = adapter("AuthorizationCode");
  await codes.upsert(expiringId, { accountId: "synthetic-account" }, 60);
  assert.ok(await codes.find(expiringId));
  // A previously read artifact may expire before consume; the update must re-check expiry.
  await db.oidcArtifact.update({
    where: { kind_id: { kind: "AuthorizationCode", id: expiringId } },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  await assert.rejects(codes.consume(expiringId), errors.InvalidGrant);
  assert.equal(
    (
      await db.oidcArtifact.findUniqueOrThrow({
        where: { kind_id: { kind: "AuthorizationCode", id: expiringId } },
      })
    ).consumedAt,
    null,
  );
  await assert.rejects(codes.consume(randomUUID()), errors.InvalidGrant);
  console.log(
    "OIDC artifact consumption: atomic one-use, replay, kind isolation, expiry and encrypted storage passed",
  );
} finally {
  await db.oidcArtifact.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
