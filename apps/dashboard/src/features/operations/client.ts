import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type GithubPeople = components["schemas"]["GithubPeople"];
export type GithubPerson = GithubPeople["people"][number];
export const githubPersonStatuses = [
  "review",
  "unfinished",
  "expired",
  "invited",
  "waiting",
  "leaving",
  "member",
  "unmanaged",
  "inactive",
  "outside",
  "removed",
] as const satisfies readonly GithubPerson["status"][];

/** Who is a member, invited, held for review or unmanaged in the GitHub organization. */
export async function loadGithubPeople(signal: AbortSignal): Promise<GithubPeople> {
  return parseAs(schemas.GithubPeople)(await request("/admin/sync/github/people", { signal }));
}
