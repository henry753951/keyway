import type { Db } from "../../lib/db.ts";
import { canonicalJson, parseGatewayConfig, signConfig } from "../app-routes/gateway-config.ts";
import { currentGeneration } from "./access-state.ts";

/**
 * After a database restore, the agents hold a newer access generation and configuration version
 * than the restored database: they refuse anything older, so protected paths fail closed (503)
 * once their copy is 300 s old, and configuration changes stop applying. This moves both
 * counters past what the agents hold, so the restored data is served again.
 *
 * `accessAbove`: the highest `accessGeneration` any agent reported (or a safe overestimate).
 * `configAbove`: the highest `appliedVersion`; the latest configuration is signed again under
 * the next version number, with the same content.
 */
export async function bumpAfterRestore(
  db: Db,
  options: { accessAbove?: number; configAbove?: number; signingKey?: string | undefined },
): Promise<{ generation: number; configVersion: number | null }> {
  if (options.accessAbove !== undefined)
    await db.$executeRaw`UPDATE "GatewayAuthState" SET "generation" = GREATEST("generation", ${BigInt(options.accessAbove)}) + 1 WHERE "id" = 1`;
  let configVersion: number | null = null;
  if (options.configAbove !== undefined) {
    if (!options.signingKey) throw new Error("GATEWAY_CONFIG_SIGNING_KEY is required");
    const signingKey = options.signingKey;
    configVersion = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('gateway_config'))`;
      const latest = await tx.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
      if (!latest) throw new Error("No configuration has been published");
      if (latest.version > options.configAbove!) return latest.version;
      const version = options.configAbove! + 1;
      const config = parseGatewayConfig(JSON.parse(latest.body));
      const body = canonicalJson({ ...config, version, issuedAt: new Date().toISOString() });
      await tx.gatewayConfigVersion.create({
        data: { version, body, signature: signConfig(body, signingKey) },
      });
      await tx.auditEvent.create({
        data: {
          action: "gateway.restore_renumber",
          targetType: "gateway_config",
          targetId: String(version),
          outcome: "success",
          detail: { from: latest.version },
        },
      });
      return version;
    });
  }
  return { generation: await currentGeneration(db), configVersion };
}
