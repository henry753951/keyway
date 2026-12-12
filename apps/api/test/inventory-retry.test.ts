import assert from "node:assert/strict";
import test from "node:test";
import { retryDelaySeconds } from "../src/features/inventory/jobs.ts";
import { InventoryError } from "../src/features/inventory/providers.ts";

test("retries back off 1, 5, then 15 minutes, capped by the sync interval", () => {
  const outage = new InventoryError("provider_unavailable");
  assert.deepEqual(
    [1, 2, 3, 4].map((attempt) => retryDelaySeconds(attempt, 60, outage)),
    [60, 300, 900, 900],
  );
  assert.equal(retryDelaySeconds(2, 15, outage), 300);
  assert.equal(retryDelaySeconds(3, 15, outage), 900);
  assert.equal(retryDelaySeconds(2, 0, outage), 300, "manual-only sync still backs off");
  assert.equal(
    retryDelaySeconds(1, 60, outage),
    60,
    "a default retryAfter is not a provider signal and does not stretch a short outage",
  );
});

test("a provider rate-limit reset is always honoured", () => {
  assert.equal(retryDelaySeconds(1, 60, new InventoryError("rate_limited", 600)), 600);
  assert.equal(retryDelaySeconds(1, 15, new InventoryError("rate_limited", 7200)), 7200);
  assert.equal(retryDelaySeconds(2, 60, new InventoryError("rate_limited", 60)), 300);
});
