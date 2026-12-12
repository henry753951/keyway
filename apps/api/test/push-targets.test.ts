import assert from "node:assert/strict";
import { test } from "node:test";
import { pushTargets } from "../src/features/notifications/delivery.ts";
import { originSessionIds } from "../src/features/notifications/notify.ts";

const phone = "6f1c0c55-2b52-4d8a-9a43-35b0f5b1a0e1";
const laptop = "0b8e7a51-8d4f-4e7e-9a0c-5d2f6f2c9b11";
const devices = [
  { id: "a", sessionId: phone },
  { id: "b", sessionId: laptop },
  // Registered before subscriptions were tied to a sign-in.
  { id: "c", sessionId: null },
];

test("a push skips the devices of the sign-ins that started it", () => {
  assert.deepEqual(
    pushTargets(devices, [phone]).map((device) => device.id),
    ["b", "c"],
  );
  assert.deepEqual(
    pushTargets(devices, [phone, laptop, undefined]).map((device) => device.id),
    ["c"],
  );
});

test("without an origin every device gets it", () => {
  assert.deepEqual(
    pushTargets(devices, []).map((device) => device.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    pushTargets(devices, [null, undefined]).map((device) => device.id),
    ["a", "b", "c"],
  );
});

test("only real session ids are kept as an origin", () => {
  assert.deepEqual(originSessionIds([phone, phone, null, undefined, "api-token:abc", ""]), [phone]);
  assert.deepEqual(originSessionIds(undefined), []);
});
