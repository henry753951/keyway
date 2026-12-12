import assert from "node:assert/strict";
import test from "node:test";
import { auditWhere } from "../src/features/admin/audit-routes.ts";
import { userListOrder, userListWhere } from "../src/features/admin/users-routes.ts";

test("user list filters combine, and passkey yes/no is about any registered passkey", () => {
  assert.deepEqual(userListWhere({}), {});
  assert.deepEqual(userListWhere({ status: "PENDING", role: "admin", passkey: "no" }), {
    AND: [
      { status: "PENDING" },
      { roles: { some: { role: { key: "admin" } } } },
      { passkeys: { none: {} } },
    ],
  });
  assert.deepEqual(userListWhere({ passkey: "yes" }), { AND: [{ passkeys: { some: {} } }] });
  const searched = userListWhere({ query: "lin" });
  assert.equal(searched.AND && Array.isArray(searched.AND) && searched.AND.length, 1);
});

test("every user sort ends on the id, so cursor pages are a total order", () => {
  for (const sort of ["newest", "oldest", "name"] as const) {
    const order = userListOrder(sort);
    assert.ok("id" in order.at(-1)!, sort);
  }
  assert.deepEqual(userListOrder("name")[0], { displayName: "asc" });
});

test("audit filters: an action is the key or a dotted prefix, system is no actor", () => {
  assert.deepEqual(auditWhere({}), {});
  assert.deepEqual(auditWhere({ action: "auth" }), {
    AND: [{ OR: [{ action: "auth" }, { action: { startsWith: "auth." } }] }],
  });
  assert.deepEqual(auditWhere({ actor: "system" }), { AND: [{ actorId: null }] });
  const subject = "0f4c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
  assert.deepEqual(auditWhere({ subject }), {
    AND: [{ OR: [{ actorId: subject }, { targetId: subject }] }],
  });
  const from = new Date("2026-12-01T00:00:00Z");
  assert.deepEqual(auditWhere({ from }), { AND: [{ createdAt: { gte: from } }] });
});
