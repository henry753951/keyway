import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import {
  promptLoginApproval,
  PROMPTS_PER_WINDOW,
} from "../src/features/cli-access/login-request.ts";
import { testDatabaseUrl } from "./test-database.ts";

const db = createDb(testDatabaseUrl().href);
const hint = "sample";
const user = await db.user.create({
  data: {
    username: hint,
    email: "sample@example.test",
    displayName: "Sample",
    status: "ACTIVE",
    activatedAt: new Date(),
  },
});
const prompt = (userCode: string, identity = hint) =>
  promptLoginApproval(db, { userCode, hint: identity, deviceName: "Laptop" });
try {
  assert.equal(await prompt("invalid"), false);
  assert.equal(await prompt("BCDF-GHJK", "unknown"), false);
  assert.equal(await prompt("BCDF-GHJK", "Sample@Example.test"), true);
  assert.equal(await prompt("BCDF-GHJK"), false, "provider retries do not create more prompts");
  const results = await Promise.all([..."BCDFGHJ"].map((letter) => prompt("KLMN-PQR" + letter)));
  assert.equal(results.filter(Boolean).length, PROMPTS_PER_WINDOW - 1);
  const rows = await db.notification.findMany({
    where: { topic: "cli.login_request", recipientId: user.id },
  });
  assert.equal(rows.length, PROMPTS_PER_WINDOW);
  for (const row of rows) {
    assert.equal(row.url, "/device");
    assert.deepEqual(row.data, { deviceName: "Laptop" });
    assert.doesNotMatch(JSON.stringify(row), /BCDF-GHJK|KLMN-PQR/);
  }
  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  assert.equal(
    await promptLoginApproval(
      db,
      { hint, userCode: "DDDD-HHHH", deviceName: null },
      new Date(Date.now() + 3600000),
    ),
    false,
  );
} finally {
  await db.$disconnect();
}
