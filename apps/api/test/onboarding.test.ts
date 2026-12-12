import assert from "node:assert/strict";
import test from "node:test";
import { nextOutcome, onboardingView } from "../src/features/onboarding/progress.ts";
import { saveOnboardingSchema } from "../src/features/onboarding/routes.ts";

test("the guide shows until the current revision is finished or closed", () => {
  assert.deepEqual(onboardingView(null, 1), { version: 1, show: true, outcome: null });
  assert.deepEqual(onboardingView({ version: 1, outcome: "DISMISSED" }, 1), {
    version: 1,
    show: false,
    outcome: "dismissed",
  });
  assert.deepEqual(onboardingView({ version: 1, outcome: "COMPLETED" }, 1), {
    version: 1,
    show: false,
    outcome: "completed",
  });
  // A revised guide shows once more, whatever happened to the earlier one.
  assert.deepEqual(onboardingView({ version: 1, outcome: "COMPLETED" }, 2), {
    version: 2,
    show: true,
    outcome: null,
  });
});

test("closing a finished guide again keeps it finished", () => {
  assert.equal(nextOutcome(null, "DISMISSED", 1), "DISMISSED");
  assert.equal(nextOutcome({ version: 1, outcome: "DISMISSED" }, "COMPLETED", 1), "COMPLETED");
  assert.equal(nextOutcome({ version: 1, outcome: "COMPLETED" }, "DISMISSED", 1), "COMPLETED");
  assert.equal(nextOutcome({ version: 1, outcome: "COMPLETED" }, "DISMISSED", 2), "DISMISSED");
});

test("the saved outcome accepts only a known revision and outcome", () => {
  assert.ok(saveOnboardingSchema.safeParse({ version: 1, outcome: "completed" }).success);
  for (const body of [
    {},
    { version: 1 },
    { version: 0, outcome: "completed" },
    { version: 1.5, outcome: "dismissed" },
    { version: 1, outcome: "COMPLETED" },
    { version: 1, outcome: "skipped" },
    { version: 1, outcome: "completed", userId: "someone-else" },
  ])
    assert.equal(saveOnboardingSchema.safeParse(body).success, false, JSON.stringify(body));
});
