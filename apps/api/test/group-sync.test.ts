import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { planGroups, policySchema, type SourceAccount } from "../src/features/group-sync/plan.ts";
const id = randomUUID();
const policy = policySchema.parse({
  realm: "example",
  accounts: [{ userId: id, username: "person" }],
  rules: [
    { role: "member", group: "staff" },
    { role: "team:12345678", group: "ops" },
  ],
});
const source: SourceAccount = { id, status: "ACTIVE", roles: ["member", "admin"] };
const groups = ["staff", "ops", "local"];
const target = { userid: "person@example", groups: ["ops", "local"] };
test("managed roles leave local grants and unpaired users alone; a global admin is not an ops grant", () => {
  const plan = planGroups(
    policy,
    [source],
    [target, { userid: "other@example", groups: ["ops"] }],
    groups,
  );
  assert.deepEqual(plan, [
    {
      userid: target.userid,
      add: ["staff"],
      remove: ["ops"],
      before: ["local", "ops"],
      after: ["local", "staff"],
    },
  ]);
  assert.deepEqual(
    planGroups(policy, [source], [{ ...target, groups: plan[0]!.after }], groups),
    [],
  );
  assert.deepEqual(planGroups(policy, [{ ...source, status: "PENDING" }], [target], groups), []);
  assert.deepEqual(
    planGroups(policy, [{ ...source, status: "DISABLED" }], [target], groups)[0]?.after,
    ["local"],
  );
});
test("missing inputs and ambiguous bindings abort the batch", () => {
  assert.throws(() => planGroups(policy, [], [target], groups));
  assert.throws(() => planGroups(policy, [source], [], groups));
  assert.throws(() => planGroups(policy, [source], [target], ["staff"]));
  assert.throws(() =>
    policySchema.parse({ ...policy, accounts: [...policy.accounts, ...policy.accounts] }),
  );
});
