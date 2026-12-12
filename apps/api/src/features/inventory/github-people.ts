import type { InventoryConfig } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { snapshotSchema, type GithubPerson, type GithubPersonStatus } from "./contracts.ts";

/** GitHub expires an organization invitation that is not accepted within seven days. */
export const GITHUB_INVITATION_TTL_MS = 7 * 24 * 60 * 60_000;

type Grant = {
  providerUserId: string;
  scope: string;
  username: string;
  state: string;
  invitationId: number | null;
  updatedAt: Date;
};
type Identity = {
  providerUserId: string;
  username: string;
  user: {
    id: string;
    displayName: string;
    email: string;
    status: string;
    activatedAt: Date | null;
  };
};
type Member = { id: string; login: string; profileUrl: string; teams: string[] };

const order: GithubPersonStatus[] = [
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
];

/**
 * One row per GitHub account Keyway knows about: linked identities, ledger rows and members of
 * the last snapshot. Mirrors what the next membership run would do, without calling GitHub.
 */
export function classifyGithubPeople(input: {
  membership: boolean;
  identities: Identity[];
  grants: Grant[];
  members: Member[] | null;
  now: Date;
}): GithubPerson[] {
  const members = new Map((input.members ?? []).map((member) => [member.id, member]));
  const identities = new Map(input.identities.map((row) => [row.providerUserId, row]));
  const ids = new Set([
    ...identities.keys(),
    ...input.grants.map((row) => row.providerUserId),
    ...members.keys(),
  ]);
  const people: GithubPerson[] = [];
  for (const id of ids) {
    const identity = identities.get(id);
    const member = members.get(id);
    const grants = input.grants.filter((row) => row.providerUserId === id);
    const orgGrant = grants.find((row) => row.scope === "");
    const live = grants.filter((row) => row.state !== "revoked");
    const active = Boolean(
      identity && identity.user.status === "ACTIVE" && identity.user.activatedAt,
    );
    // Without membership sync nothing is invited or removed, so nothing is "leaving".
    const wanted = active || !input.membership;
    let status: GithubPersonStatus;
    let since: Date | null = null;
    let expiresAt: Date | null = null;
    const review = live.find((row) => row.state === "review");
    const unfinished = live.find((row) => row.state === "applying" || row.state === "revoking");
    if (review) {
      status = "review";
      since = review.updatedAt;
    } else if (unfinished) {
      status = "unfinished";
      since = unfinished.updatedAt;
    } else if (member) {
      const owned = orgGrant?.state === "owned";
      status = !identity ? "outside" : !owned ? "unmanaged" : wanted ? "member" : "leaving";
    } else if (orgGrant?.state === "owned") {
      since = orgGrant.updatedAt;
      expiresAt = new Date(since.getTime() + GITHUB_INVITATION_TTL_MS);
      status = !wanted ? "leaving" : expiresAt <= input.now ? "expired" : "invited";
    } else if (identity) status = active ? "waiting" : "inactive";
    else {
      status = "removed";
      since = orgGrant?.updatedAt ?? grants[0]?.updatedAt ?? null;
    }
    const login = member?.login ?? orgGrant?.username ?? identity?.username ?? grants[0]?.username;
    if (!login) continue;
    people.push({
      githubId: id,
      login,
      profileUrl: member?.profileUrl ?? `https://github.com/${encodeURIComponent(login)}`,
      account: identity
        ? {
            id: identity.user.id,
            displayName: identity.user.displayName,
            email: identity.user.email,
          }
        : null,
      status,
      teams: member?.teams ?? [],
      since: since?.toISOString() ?? null,
      expiresAt: expiresAt?.toISOString() ?? null,
    });
  }
  const name = (person: GithubPerson) => person.account?.displayName ?? person.login;
  return people.sort(
    (a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status) ||
      name(a).localeCompare(name(b), "zh-Hant"),
  );
}

/** Reads the ledger, linked identities and last snapshot; never calls GitHub. */
export async function loadGithubPeople(db: Db, config: InventoryConfig, now = new Date()) {
  const org = config.SYNC_GITHUB_ORG ?? "";
  const [identities, grants, source] = await Promise.all([
    db.externalIdentity.findMany({
      where: { provider: "GITHUB" },
      select: {
        providerUserId: true,
        username: true,
        user: {
          select: {
            id: true,
            displayName: true,
            email: true,
            status: true,
            activatedAt: true,
          },
        },
      },
      take: 5000,
    }),
    db.githubGrant.findMany({
      where: { organization: org },
      orderBy: { updatedAt: "desc" },
      take: 5000,
    }),
    db.inventorySource.findUnique({ where: { provider: "github" } }),
  ]);
  const current = source?.target === org ? source : null;
  const snapshot = current?.snapshot ? snapshotSchema.parse(current.snapshot) : null;
  const membership = config.SYNC_GITHUB_MEMBERSHIP_ENABLED;
  return {
    organization: org,
    mode: membership ? ("membership" as const) : ("inventory" as const),
    observedAt: current?.observedAt?.toISOString() ?? null,
    people: classifyGithubPeople({
      membership,
      identities,
      grants,
      members: snapshot?.members ?? null,
      now,
    }),
  };
}
