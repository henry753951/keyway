import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountMappings, mappedAccount } from "../src/idp/account-mapping.ts";
const userId = randomUUID();
const app = { id: randomUUID(), oidcClientId: "storage", requiresNasAccount: false, ownerId: null };
const account = { userId, username: "old-name", groups: [{ role: "storage", group: "staff" }] };
const config = [{ applicationId: app.id, clientId: "storage", accounts: [account] }];
const roles = new Set(["storage", "admin"]);
test("mapped accounts require both immutable IDs, an unowned app and the reviewed roles", () => {
  assert.deepEqual(mappedAccount(config, app, userId, roles), {
    username: "old-name",
    groups: ["staff"],
  });
  assert.equal(mappedAccount(config, app, randomUUID(), roles), null);
  assert.equal(mappedAccount(config, app, userId, new Set(["admin"])), null);
  for (const change of [
    { id: randomUUID() },
    { oidcClientId: "changed" },
    { ownerId: randomUUID() },
    { ownerRoleId: randomUUID() },
    { requiresNasAccount: true },
  ]) {
    assert.equal(mappedAccount(config, { ...app, ...change }, userId, roles), null);
  }
  assert.equal(
    mappedAccount(config, { ...app, id: randomUUID(), oidcClientId: "other" }, userId, roles),
    undefined,
  );
});
test("ambiguous identities and groups fail at startup", () => {
  assert.ok(accountMappings.safeParse(config).success);
  assert.ok(!accountMappings.safeParse([...config, ...config]).success);
  for (const duplicate of [
    { ...account, username: "other" },
    { ...account, userId: randomUUID(), username: "OLD-NAME" },
  ]) {
    assert.ok(
      !accountMappings.safeParse([{ ...config[0], accounts: [account, duplicate] }]).success,
    );
  }
  assert.ok(
    !accountMappings.safeParse([
      { ...config[0], accounts: [{ ...account, groups: [...account.groups, ...account.groups] }] },
    ]).success,
  );
});

test("one application policy projects current team memberships without implicit admin grants", () => {
  const groupRules = [{ role: "team:12345678", group: "review" }];
  const accounts = [{ userId, username: "existing" }];
  const mapping = { applicationId: app.id, clientId: "storage", accounts, groupRules };
  const parsed = accountMappings.parse([mapping]);
  assert.deepEqual(mappedAccount(parsed, app, userId, new Set(["team:12345678", "admin"])), {
    username: "existing",
    groups: ["review"],
  });
  assert.deepEqual(mappedAccount(parsed, app, userId, new Set(["admin"])), {
    username: "existing",
    groups: [],
  });
  assert.equal(mappedAccount(parsed, app, randomUUID(), roles), null);
  assert.equal(accountMappings.safeParse([{ ...mapping, accounts: [account] }]).success, false);
  assert.equal(
    accountMappings.safeParse([{ ...mapping, groupRules: [...groupRules, ...groupRules] }]).success,
    false,
  );
  assert.equal(accountMappings.safeParse([{ ...mapping, groupRules: undefined }]).success, false);
});
