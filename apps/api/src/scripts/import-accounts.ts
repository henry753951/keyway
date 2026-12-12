import { readFileSync } from "node:fs";
import { parseAccounts, stageAccounts } from "../features/invites/import-accounts.ts";
import { createDb } from "../lib/db.ts";

async function run() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--validate", "--preview", "--apply"].includes(args[0] ?? ""))
    throw new Error("Invalid mode");
  const rows = parseAccounts(JSON.parse(readFileSync(0, "utf8")));
  if (args[0] === "--validate") {
    console.log(
      JSON.stringify({
        total: rows.length,
        administrators: rows.filter((r) => r.roles.includes("admin")).length,
      }),
    );
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error("Missing database");
  const db = createDb(process.env.DATABASE_URL);
  try {
    console.log(JSON.stringify(await stageAccounts(db, rows, args[0] === "--apply")));
  } finally {
    await db.$disconnect();
  }
}
run().catch(() => {
  console.error(
    "Account import stopped. Check the mode, manifest, database and existing identity bindings. No invitations were sent.",
  );
  process.exitCode = 1;
});
