import { z } from "zod";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { dsmUser, withDsm, NasError } from "./dsm.ts";
import { nasRuntime } from "./settings.ts";
import { linkedFingerprint } from "./linked.ts";

const manifest = z
  .array(
    z.strictObject({
      userId: z.uuid().toLowerCase(),
      username: z.string().min(1).max(64),
      nasUid: z.number().int().positive(),
      description: z.string().trim().min(1),
      tier: z.enum(["MEMBER", "ADMIN"]),
    }),
  )
  .min(1)
  .max(100);
function check(condition: unknown): asserts condition {
  if (!condition) throw new NasError("nas_link_conflict");
}

/** Operator-only import. Never mutate DSM. A preview grants no authority to a later invocation. */
export async function linkExistingNas(db: Db, env: Config, input: unknown, apply = false) {
  const rows = manifest.parse(input).sort((a, b) => a.userId.localeCompare(b.userId));
  const config = await nasRuntime(db, env);
  for (const keys of [
    rows.map((r) => r.userId),
    rows.map((r) => r.nasUid),
    rows.map((r) => r.username.toLowerCase()),
    rows.map((r) => r.description),
  ])
    check(new Set<string | number>(keys).size === rows.length);
  const verified = await withDsm(config, async (session) => {
    const results = [];
    for (const row of rows) {
      check(
        !["root", "admin", "guest", config.NAS_API_USERNAME?.toLowerCase()].includes(
          row.username.toLowerCase(),
        ) && !row.description.startsWith("Keyway "),
      );
      const remote = await dsmUser(config, session, row.username);
      check(
        remote.name === row.username &&
          remote.uid === row.nasUid &&
          remote.description === row.description &&
          remote.expired === "normal" &&
          remote.email,
      );
      results.push({
        ...row,
        email: remote.email,
        fingerprint: linkedFingerprint(config, row.userId, remote),
      });
    }
    return results;
  });
  return db.$transaction(
    async (tx) => {
      let created = 0;
      for (const row of verified) {
        const { userId, username, nasUid, tier, fingerprint } = row;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"nas-account:" + userId},0))::text`;
        await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR UPDATE`;
        const user = await tx.user.findUnique({ where: { id: userId } });
        check(
          user &&
            user.kind === "PERSON" &&
            user.status !== "DISABLED" &&
            user.email.toLowerCase() === row.email.toLowerCase(),
        );
        const occupied = await tx.nasAccount.findMany({
          where: {
            OR: [{ userId }, { username: { equals: username, mode: "insensitive" } }, { nasUid }],
          },
        });
        if (occupied.length) {
          const account = occupied[0];
          check(
            occupied.length === 1 &&
              account &&
              account.userId === userId &&
              account.username === username &&
              account.nasUid === nasUid &&
              account.linkedFingerprint === fingerprint &&
              account.tier === tier &&
              user.nasTier === tier &&
              user.nasAccessUpdatedAt &&
              !account.leaseToken,
          );
          continue;
        }
        check(!user.nasTier && !user.nasAccessUpdatedAt);
        created++;
        if (!apply) continue;
        const now = new Date();
        await tx.user.update({
          where: { id: userId },
          data: { nasTier: tier, nasAccessUpdatedAt: now },
        });
        await tx.nasAccount.create({
          data: {
            userId,
            username,
            nasUid,
            tier,
            linkedFingerprint: fingerprint,
            status: user.status === "ACTIVE" ? "ACTIVE" : "APPLYING",
            appliedEmail: row.email,
            verifiedAt: now,
          },
        });
        await tx.auditEvent.create({
          data: {
            action: "nas.link",
            targetType: "user",
            targetId: userId,
            outcome: "success",
            detail: { source: "operator", tier },
          },
        });
      }
      return { apply, total: rows.length, created, unchanged: rows.length - created };
    },
    { isolationLevel: "Serializable", timeout: 30000 },
  );
}
