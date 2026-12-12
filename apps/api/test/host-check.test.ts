import test from "node:test";
import assert from "node:assert/strict";
import { checkHost } from "../src/features/app-routes/host-check.ts";
test("DNS preview requires one matching address and distinguishes lookup failures", async () => {
  const run = (answers: string[]) =>
    checkHost("docs.example.org", "192.0.2.1", async () => answers);
  assert.equal((await run(["192.0.2.1", "192.0.2.1"])).ok, true);
  assert.equal((await run(["192.0.2.1", "2001:db8::1"])).reason, "mismatch");
  assert.equal((await run([])).reason, "missing");
  assert.equal(
    (
      await checkHost("docs.example.org", "192.0.2.1", async () => {
        throw Error();
      })
    ).reason,
    "unreachable",
  );
});
