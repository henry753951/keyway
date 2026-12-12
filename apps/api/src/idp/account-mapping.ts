import { projectGroups } from "../features/group-sync/project.ts";
import { z } from "zod";

const name = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_.@-]+$/);
const rules = z
  .array(z.strictObject({ role: z.string().regex(/^[A-Za-z0-9_.:@-]{1,128}$/), group: name }))
  .max(128);
const account = z.strictObject({
  userId: z.uuid(),
  username: name,
  groups: rules.optional(),
});
const mapping = z.strictObject({
  clientId: z.string().min(1).max(256),
  applicationId: z.uuid(),
  groupRules: rules.optional(),
  accounts: z.array(account).min(1),
});

function distinct(keys: string[]) {
  return new Set(keys.map((key) => key.toLowerCase())).size === keys.length;
}

export const accountMappings = z
  .array(mapping)
  .min(1)
  .refine(
    (apps) =>
      distinct(apps.map((a) => a.clientId)) &&
      distinct(apps.map((a) => a.applicationId)) &&
      apps.every(
        (a) =>
          distinct(a.accounts.map((x) => x.userId)) &&
          distinct(a.accounts.map((x) => x.username)) &&
          (a.groupRules !== undefined
            ? distinct(a.groupRules.map((g) => g.group)) &&
              a.accounts.every((x) => x.groups === undefined)
            : a.accounts.every(
                (x) => x.groups !== undefined && distinct(x.groups.map((g) => g.group)),
              )),
      ),
    "Duplicate application, account or group in OIDC mappings",
  );
export type AccountMappings = z.infer<typeof accountMappings>;

/** Undefined for ordinary clients. Refuse stale bindings and partial group sets. */
export function mappedAccount(
  mappings: AccountMappings | undefined,
  app: {
    id: string;
    oidcClientId: string | null;
    requiresNasAccount: boolean;
    ownerId: string | null;
    ownerRoleId?: string | null;
  },
  userId: string,
  roles: ReadonlySet<string>,
) {
  const mapping = mappings?.find(
    (m) => m.clientId === app.oidcClientId || m.applicationId === app.id,
  );
  if (!mapping) return undefined;
  if (
    mapping.applicationId !== app.id ||
    mapping.clientId !== app.oidcClientId ||
    app.requiresNasAccount ||
    app.ownerId !== null ||
    app.ownerRoleId != null
  )
    return null;
  const entry = mapping.accounts.find((x) => x.userId === userId);
  if (!entry) return null;
  if (mapping.groupRules)
    return { username: entry.username, groups: projectGroups(mapping.groupRules, roles) };
  if (!entry.groups || !entry.groups.every((g) => roles.has(g.role))) return null;
  return { username: entry.username, groups: entry.groups.map((g) => g.group) };
}
