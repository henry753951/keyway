import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultPrefix,
  prefixFormatProblem,
  prefixFromUsername,
  prefixWildcards,
  withCollisionSuffix,
} from "../src/features/app-routes/personal-prefix.ts";
test("usernames become prefixes: lowercase, separators to dashes, the rest dropped", () => {
  assert.equal(prefixFromUsername("Alice.Smith_2"), "alice-smith-2");
  assert.equal(prefixFromUsername("--a--"), "a");
  assert.equal(prefixFromUsername("中文"), "member");
  assert.equal(prefixFromUsername(""), "member");
  assert.equal(prefixFromUsername("x".repeat(70)).length, 63);
  // Truncation can leave a dash at the end: it goes too.
  const cut = prefixFromUsername(`${"a".repeat(62)}-b`);
  assert.equal(cut, "a".repeat(62));
});

test("collisions get -2, -3, … within 63 characters", () => {
  assert.equal(withCollisionSuffix("lab", 2), "lab-2");
  const long = withCollisionSuffix("b".repeat(63), 12);
  assert.equal(long.length, 63);
  assert.ok(long.endsWith("-12"));
});

test("defaultPrefix takes the first free candidate", async () => {
  const taken = new Set(["bob", "bob-2"]);
  const chosen = await defaultPrefix("Bob", async (candidate) => !taken.has(candidate));
  assert.equal(chosen, "bob-3");
  assert.equal(await defaultPrefix("Carol", async () => true), "carol");
});

test("a prefix must be a DNS label and not a reserved name", () => {
  assert.equal(prefixFormatProblem("kim-lab"), null);
  assert.equal(prefixFormatProblem("a"), null);
  for (const reserved of ["www", "infra", "int", "apps", "admin", "sso"])
    assert.equal(prefixFormatProblem(reserved), "prefix_reserved", reserved);
  for (const invalid of ["-a", "a-", "A", "a_b", "a.b", "x".repeat(64), ""])
    assert.equal(prefixFormatProblem(invalid), "prefix_invalid", invalid);
});

test("wildcards are operator instructions, one per distinct configured suffix", () => {
  assert.deepEqual(
    prefixWildcards("alice", ["apps.example.org", "apps.example.org", "vpn.example.org"]),
    ["*.alice.apps.example.org", "*.alice.vpn.example.org"],
  );
});
