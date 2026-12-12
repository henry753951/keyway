import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { parseAccounts, stageAccounts } from "../src/features/invites/import-accounts.ts";
import { testDatabaseUrl } from "./test-database.ts";
const db = createDb(testDatabaseUrl().href);
const accounts = Array.from({ length: 7 }, (_, i) => ({
  username: "person" + i,
  email: "person" + i + "@example.test",
  displayName: "Person " + i,
  externalId: String(i),
  roles: i < 5 ? ["admin", "member"] : ["member"],
}));
const input = { source: "directory", accounts };
try {
  const rows = parseAccounts(input);
  assert.throws(() =>
    parseAccounts({
      ...input,
      accounts: [...accounts, { ...accounts[0], username: "duplicate", externalId: "8" }],
    }),
  );
  assert.equal((await stageAccounts(db, rows, false)).newAccounts, 7);
  assert.equal(await db.user.count(), 0);
  assert.equal((await stageAccounts(db, rows, true)).created, 7);
  assert.equal((await stageAccounts(db, rows, true)).existing, 7);
  assert.equal(
    await db.user.count({ where: { status: "PENDING", emailVerifiedAt: null, activatedAt: null } }),
    7,
  );
  assert.equal(await db.userRole.count({ where: { role: { key: "admin" } } }), 5);
  assert.equal(await db.userInvite.count(), 0);
  await assert.rejects(stageAccounts(db, parseAccounts({ ...input, source: "other" }), true));
  await assert.rejects(
    stageAccounts(
      db,
      parseAccounts({ ...input, accounts: accounts.map((x) => ({ ...x, roles: ["admin"] })) }),
      true,
    ),
  );
  assert.equal(await db.user.count(), 7);
} finally {
  await db.$disconnect();
}
