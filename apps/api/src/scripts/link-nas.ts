import { readFileSync } from "node:fs";
import { linkExistingNas } from "../features/nas/link-existing.ts";
import { readConfig } from "../lib/config.ts";
import { createDb } from "../lib/db.ts";

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || (mode !== "--preview" && mode !== "--apply"))
    throw new Error("mode");
  const config = readConfig();
  const db = createDb(config.DATABASE_URL);
  try {
    const result = await linkExistingNas(
      db,
      config,
      JSON.parse(readFileSync(0, "utf8")),
      mode === "--apply",
    );
    console.log(JSON.stringify(result));
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(
    "NAS link stopped. Verify the manifest, connector, original identities and assignments.",
  );
  process.exitCode = 1;
});
