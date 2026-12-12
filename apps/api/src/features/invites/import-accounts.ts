import { createHash } from "node:crypto";
import { z } from "zod";
import { createUserSchema } from "../../http/contracts.ts";
import { normalizedIdentity } from "../../lib/security.ts";
import type { Db } from "../../lib/db.ts";

const manifest = z.strictObject({
  source: z.string().min(1).max(200),
  accounts: z
    .array(
      createUserSchema
        .pick({ username: true, email: true, displayName: true, roles: true })
        .extend({ externalId: z.string().trim().min(1).max(200) })
        .strict(),
    )
    .min(1)
    .max(500),
});
export function parseAccounts(value: unknown) {
  const { source, accounts } = manifest.parse(value);
  const rows = accounts.map(({ externalId, username, email, displayName, roles }) => {
    // UUIDv8: stable for a given source identity. Never use an email address to adopt an account.
    const hex = createHash("sha256")
      .update(JSON.stringify(["keyway-import-v1", source, externalId]))
      .digest("hex");
    const id = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "8" + hex.slice(13, 16),
      "a" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
    return {
      id,
      username: normalizedIdentity(username),
      email: normalizedIdentity(email),
      displayName,
      roles: roles.sort(),
    };
  });
  for (const field of ["id", "username", "email"] as const)
    if (new Set(rows.map((row) => row[field])).size !== rows.length)
      throw new Error("Duplicate import " + field);
  return rows;
}
export async function stageAccounts(
  db: Db,
  rows: ReturnType<typeof parseAccounts>,
  apply: boolean,
) {
  return db.$transaction(
    async (tx) => {
      const roles = await tx.role.findMany({ select: { key: true, id: true } });
      const existing = await tx.user.findMany({
        where: {
          OR: [
            { id: { in: rows.map((r) => r.id) } },
            { email: { in: rows.map((r) => r.email), mode: "insensitive" } },
            { username: { in: rows.map((r) => r.username), mode: "insensitive" } },
          ],
        },
        include: { roles: { select: { role: { select: { key: true } } } } },
      });
      const fresh = rows.filter((row) => {
        const byId = existing.find((user) => user.id === row.id);
        if (
          existing.some(
            (user) =>
              user.id !== row.id &&
              (normalizedIdentity(user.email) === row.email ||
                normalizedIdentity(user.username) === row.username),
          )
        )
          throw new Error("Account belongs to another identity");
        if (!byId) return true;
        if (
          byId.email !== row.email ||
          byId.username !== row.username ||
          byId.displayName !== row.displayName ||
          byId.roles
            .map((r) => r.role.key)
            .sort()
            .join() !== row.roles.join()
        )
          throw new Error("Existing account differs from import");
        return false;
      });
      if (apply && fresh.length) {
        for (const key of new Set(fresh.flatMap((row) => row.roles))) {
          if (!roles.some((r) => r.key === key))
            roles.push(
              await tx.role.create({
                data: { key, label: key === "admin" ? "Administrator" : "Member" },
              }),
            );
        }
        for (const { roles: keys, ...person } of fresh) {
          await tx.user.create({
            data: {
              ...person,
              status: "PENDING",
              roles: { create: keys.map((key) => ({ role: { connect: { key } } })) },
            },
          });
          await tx.auditEvent.create({
            data: {
              action: "operator.account.import",
              targetType: "user",
              targetId: person.id,
              outcome: "success",
              detail: { roles: keys },
            },
          });
        }
      }
      return {
        total: rows.length,
        administrators: rows.filter((r) => r.roles.includes("admin")).length,
        newAccounts: fresh.length,
        existing: rows.length - fresh.length,
        created: apply ? fresh.length : 0,
      };
    },
    { isolationLevel: "Serializable", timeout: 30000 },
  );
}
