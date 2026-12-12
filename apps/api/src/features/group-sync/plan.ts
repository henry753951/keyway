import { projectGroups } from "./project.ts";
import { z } from "zod";
import type { Db } from "../../lib/db.ts";

const group = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/);
const unique = (values: string[]) => new Set(values).size === values.length;

/** Only immutable, explicitly paired identities are in scope. No email or login-name matching. */
export const policySchema = z
  .strictObject({
    realm: group,
    rules: z.array(z.strictObject({ role: z.string().min(1), group })).min(1),
    accounts: z
      .array(z.strictObject({ userId: z.uuid(), username: z.string().regex(/^[a-zA-Z0-9._-]+$/) }))
      .min(1),
  })
  .refine(
    (p) =>
      unique(p.rules.map((x) => x.group)) &&
      unique(p.accounts.map((x) => x.userId)) &&
      unique(p.accounts.map((x) => x.username.toLowerCase())),
    "Ambiguous group or identity mapping",
  );
export type GroupPolicy = z.infer<typeof policySchema>;
export type SourceAccount = {
  id: string;
  status: "ACTIVE" | "DISABLED" | "PENDING";
  roles: string[];
};
export type TargetAccount = { userid: string; groups: string[] };

export function planGroups(
  policy: GroupPolicy,
  source: SourceAccount[],
  target: TargetAccount[],
  available: string[],
) {
  const managed = new Set(policy.rules.map((x) => x.group));
  if (
    !unique(target.map((x) => x.userid)) ||
    !unique(source.map((x) => x.id)) ||
    policy.rules.some((r) => !available.includes(r.group))
  )
    throw new Error("Incomplete target or duplicate account");
  return policy.accounts.flatMap(({ userId, username }) => {
    const userid = username + "@" + policy.realm;
    const local = target.find((x) => x.userid === userid);
    const person = source.find((x) => x.id === userId);
    if (!person) throw new Error("Source account not found");
    if (person.status === "PENDING") return [];
    if (!local) throw new Error("Target account not found");
    const desired =
      person.status === "ACTIVE" ? projectGroups(policy.rules, new Set(person.roles)) : [];
    const add = desired.filter((g) => !local.groups.includes(g));
    const remove = local.groups.filter((g) => managed.has(g) && !desired.includes(g));
    if (!add.length && !remove.length) return [];
    return [
      {
        userid,
        add,
        remove,
        before: [...local.groups].sort(),
        after: [...new Set([...local.groups.filter((g) => !managed.has(g)), ...desired])].sort(),
      },
    ];
  });
}

/** Refuse a partial read or deleted role instead of treating it as an instruction to revoke. */
export async function sourceAccounts(db: Db, policy: GroupPolicy): Promise<SourceAccount[]> {
  return db.$transaction(
    async (tx) => {
      const keys = [...new Set(policy.rules.map((r) => r.role))];
      if ((await tx.role.count({ where: { key: { in: keys } } })) !== keys.length)
        throw new Error("Missing managed role");
      const users = await tx.user.findMany({
        where: { id: { in: policy.accounts.map((x) => x.userId) } },
        select: { id: true, status: true, roles: { select: { role: { select: { key: true } } } } },
      });
      if (users.length !== policy.accounts.length) throw new Error("Missing paired user");
      return users.map((u) => ({
        id: u.id,
        status: u.status,
        roles: u.roles.map((r) => r.role.key),
      }));
    },
    { isolationLevel: "RepeatableRead" },
  );
}
