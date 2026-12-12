import { z } from "@hono/zod-openapi";

export const providerSchema = z.enum(["github"]);
export const snapshotSchema = z
  .object({
    members: z.array(
      z.object({
        id: z.string(),
        login: z.string(),
        profileUrl: z.url(),
        teams: z.array(z.string()),
      }),
    ),
    membership: z
      .object({
        invited: z.number().int(),
        addedTeams: z.number().int(),
        removed: z.number().int(),
        reviews: z.number().int(),
      })
      .optional(),
  })
  .openapi("InventorySnapshot");
export const jobSchema = z
  .object({
    id: z.uuid(),
    provider: providerSchema,
    target: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed"]),
    updatedAt: z.iso.datetime(),
    summary: z.string().nullable(),
    errorCode: z.string().nullable(),
  })
  .openapi("SyncJob");
export const overviewSchema = z
  .object({
    intervalMinutes: z.number().int(),
    sources: z.array(
      z.object({
        provider: providerSchema,
        target: z.string().nullable(),
        configured: z.boolean(),
        mode: z.enum(["inventory", "membership"]),
        observedAt: z.iso.datetime().nullable(),
        nextAttemptAt: z.iso.datetime().nullable(),
        snapshot: snapshotSchema.nullable(),
      }),
    ),
    jobs: z.array(jobSchema),
  })
  .openapi("SyncOverview");
export const githubPersonStatusSchema = z.enum([
  // Needs an administrator: an external grant Keyway will not adopt or change.
  "review",
  // A write whose result is unknown; the next run settles it from what GitHub shows.
  "unfinished",
  // Not accepted within seven days; the next run sends a new invitation.
  "expired",
  "invited",
  // Linked and eligible; the next membership run invites (or, without it, nobody does).
  "waiting",
  // Keyway granted it but the account no longer qualifies; the next run removes it.
  "leaving",
  "member",
  // A member whose access Keyway did not create, so Keyway never removes it.
  "unmanaged",
  // Linked, but the account is not active (never activated, or disabled).
  "inactive",
  // An organization member with no linked Keyway account.
  "outside",
  // Keyway removed what it had granted.
  "removed",
]);
export const githubPeopleSchema = z
  .object({
    organization: z.string(),
    mode: z.enum(["inventory", "membership"]),
    observedAt: z.iso.datetime().nullable(),
    people: z.array(
      z.object({
        githubId: z.string(),
        login: z.string(),
        profileUrl: z.url(),
        account: z.object({ id: z.uuid(), displayName: z.string(), email: z.string() }).nullable(),
        status: githubPersonStatusSchema,
        teams: z.array(z.string()),
        /** When the current status began: invitation sent, write attempted, or removal. */
        since: z.iso.datetime().nullable(),
        expiresAt: z.iso.datetime().nullable(),
      }),
    ),
  })
  .openapi("GithubPeople");
export type Provider = z.infer<typeof providerSchema>;
export type GithubPersonStatus = z.infer<typeof githubPersonStatusSchema>;
export type GithubPerson = z.infer<typeof githubPeopleSchema>["people"][number];
export type InventorySnapshot = z.infer<typeof snapshotSchema>;
