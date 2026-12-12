// The short-lived tables are UNLOGGED and the hot lookups have their indexes (migration
// 20261208010000_ephemeral_tables). A test database that was migrated by the runner shows both.
import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { testDatabaseUrl } from "./test-database.ts";

const db = createDb(testDatabaseUrl().href);

try {
  // relpersistence: 'u' = unlogged, 'p' = permanent (logged).
  const persistence = await db.$queryRaw<{ name: string; persistence: string }[]>`
    SELECT c.relname AS name, c.relpersistence::text AS persistence FROM pg_class c
    WHERE c.relname IN ('RateLimitBucket', 'PasskeyChallenge', 'GatewayProbe',
      'GatewayProbeResult', 'GatewayProbe_seq_seq', 'NotificationDelivery')
    ORDER BY 1`;
  const byName = Object.fromEntries(persistence.map((row) => [row.name, row.persistence]));
  assert.deepEqual(
    byName,
    {
      GatewayProbe: "u",
      GatewayProbeResult: "u",
      GatewayProbe_seq_seq: "p",
      NotificationDelivery: "p",
      PasskeyChallenge: "u",
      RateLimitBucket: "u",
    },
    "unlogged tables, and the probe's sequence stays logged",
  );

  const indexes = await db.$queryRaw<{ name: string }[]>`
    SELECT indexname AS name FROM pg_indexes
    WHERE indexname IN ('NotificationDelivery_pending_nextAt_idx',
      'PasskeyChallenge_purpose_createdAt_idx', 'PasskeyChallenge_userId_purpose_createdAt_idx',
      'InventoryRun_claim_idx', 'InventoryRun_createdAt_id_idx')
    ORDER BY 1`;
  assert.deepEqual(
    indexes.map((row) => row.name),
    [
      "InventoryRun_claim_idx",
      "InventoryRun_createdAt_id_idx",
      "NotificationDelivery_pending_nextAt_idx",
      "PasskeyChallenge_purpose_createdAt_idx",
      "PasskeyChallenge_userId_purpose_createdAt_idx",
    ],
  );
  const pending = await db.$queryRaw<{ definition: string }[]>`
    SELECT indexdef AS definition FROM pg_indexes
    WHERE indexname = 'NotificationDelivery_pending_nextAt_idx'`;
  assert.match(pending[0]?.definition ?? "", /WHERE \("?state"? = 'PENDING'/);
  console.log("ephemeral tables and indexes are in place");
} finally {
  await db.$disconnect();
}
