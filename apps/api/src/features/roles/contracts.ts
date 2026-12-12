import { z } from "@hono/zod-openapi";

const roleSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    name: z.string(),
    team: z.boolean(),
    members: z.number().int(),
  })
  .openapi("Role");

export const rolesSchema = z.object({ roles: z.array(roleSchema) }).openapi("Roles");

export const roleInputSchema = z
  .object({ name: z.string().trim().min(1).max(40) })
  .strict()
  .openapi("RoleInput");

export const roleMemberInputSchema = z
  .object({ userId: z.uuid() })
  .strict()
  .openapi("RoleMemberInput");

const named = z.object({ id: z.uuid(), name: z.string() });

export const roleDetailSchema = roleSchema
  .extend({
    people: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        username: z.string(),
        status: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
      }),
    ),
  })
  .openapi("RoleDetail");

export const roleDeletionSchema = z
  .object({
    name: z.string(),
    members: z.number().int(),
    ownedApps: z.array(named),
    accessApps: z.array(named),
    directoryApps: z.array(named),
    links: z.array(named),
  })
  .openapi("RoleDeletion");
