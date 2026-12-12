import { z } from "zod";
import { createDb } from "../lib/db.ts";
import {
  IDENTITY_KEY_GRACE_MS,
  publishedIdentityKeys,
  rotateIdentityKey,
} from "../features/gateway/identity-keys.ts";

/**
 * Host-operator command for the gateway identity signing key (run in the API pod):
 *   node apps/api/src/scripts/gateway-identity-key.ts status
 *   node apps/api/src/scripts/gateway-identity-key.ts rotate [--now | --revoke-previous]
 * Keys also rotate on their own every 30 days. `rotate` publishes the next key and agents
 * switch to it after the 10-minute lead time; `--now` switches at once; `--revoke-previous`
 * switches at once and unpublishes older keys (suspected compromise).
 */
const [command, flag] = z
  .tuple([z.enum(["status", "rotate"]), z.enum(["--now", "--revoke-previous"]).optional()])
  .parse(process.argv.slice(2));
const env = z
  .object({ DATABASE_URL: z.url(), GATEWAY_AGENT_TOKEN: z.string().min(32).optional() })
  .parse(process.env);
const db = createDb(env.DATABASE_URL);

try {
  if (command === "rotate") {
    if (!env.GATEWAY_AGENT_TOKEN) throw new Error("GATEWAY_AGENT_TOKEN is required to seal keys");
    const key = await rotateIdentityKey(db, env.GATEWAY_AGENT_TOKEN, {
      immediate: flag !== undefined,
      revokePrevious: flag === "--revoke-previous",
    });
    process.stdout.write(
      `New identity key ${key?.kid} ${flag ? "is active" : "is published; agents switch to it in 10 minutes"}.\n`,
    );
  }
  const rows = await db.gatewayIdentityKey.findMany({ orderBy: { createdAt: "desc" } });
  const published = new Set((await publishedIdentityKeys(db)).keys.map((key) => key.kid));
  for (const row of rows)
    process.stdout.write(
      `${row.kid}  created ${row.createdAt.toISOString()}  ${
        row.retiredAt
          ? `retired ${row.retiredAt.toISOString()}${published.has(row.kid) ? ` (published until ${new Date(row.retiredAt.getTime() + IDENTITY_KEY_GRACE_MS).toISOString()})` : ""}`
          : "unretired (active, or next while within 10 minutes of creation)"
      }\n`,
    );
} finally {
  await db.$disconnect();
}
