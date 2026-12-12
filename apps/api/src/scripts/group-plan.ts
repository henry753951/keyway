import { readFileSync } from "node:fs";
import { z } from "zod";
import { createDb } from "../lib/db.ts";
import { planGroups, policySchema, sourceAccounts } from "../features/group-sync/plan.ts";

/** Stdin carries a complete snapshot. Only the approved source identities are read. */
const snapshot = z.strictObject({
  policy: policySchema,
  target: z.array(z.strictObject({ userid: z.string(), groups: z.array(z.string()) })),
  available: z.array(z.string()),
});
async function run() {
  if (!process.env.DATABASE_URL) throw new Error("No database");
  const { policy, target, available } = snapshot.parse(JSON.parse(readFileSync(0, "utf8")));
  const db = createDb(process.env.DATABASE_URL);
  try {
    const accounts = await sourceAccounts(db, policy);
    const changes = planGroups(policy, accounts, target, available);
    process.stdout.write(JSON.stringify({ changes }));
  } finally {
    await db.$disconnect();
  }
}
run().catch(() => {
  console.error("Incomplete or ambiguous membership snapshot. No plan produced.");
  process.exitCode = 1;
});
