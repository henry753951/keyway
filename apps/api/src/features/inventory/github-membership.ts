import { z } from "zod";
import type { InventoryConfig } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { collectGithub, githubInstallationToken, InventoryError, transport } from "./providers.ts";

const personSchema = z.object({
  id: z.number().int().positive().safe(),
  login: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
});
const membershipSchema = z.object({
  role: z.enum(["admin", "member"]),
  state: z.enum(["active", "pending"]),
});
const teamMembershipSchema = z.object({
  role: z.enum(["member", "maintainer"]),
  state: z.enum(["active", "pending"]),
});
const invitationSchema = z.object({
  id: z.number().int().positive().safe(),
  login: z.string().nullable(),
  role: z.string(),
  created_at: z.string().max(64).optional(),
});

/** Setup, invitation pages and the closing snapshot (org members, Teams and their members). */
export const GITHUB_BUDGET_BASE = 200;
/** User lookup, org and Team membership reads and at most a few writes for one identity. */
export const GITHUB_BUDGET_PER_IDENTITY = 8;
/** One run never spends most of an installation's hourly allowance (at least 5,000). */
export const GITHUB_BUDGET_CAP = 4000;
/** Stop while GitHub still reports this many requests left; the run retries after its reset. */
export const GITHUB_RATE_RESERVE = 100;
/** Allowed difference between GitHub's and Keyway's clocks when dating an invitation. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** Requests one membership run may make; it grows with the identities to reconcile. */
export function githubRequestBudget(identities: number): number {
  return Math.min(GITHUB_BUDGET_CAP, GITHUB_BUDGET_BASE + GITHUB_BUDGET_PER_IDENTITY * identities);
}

/**
 * Counts every request against the run's budget and stops before GitHub's own allowance runs
 * out (the transport separately turns 403/429 rate-limit answers into `rate_limited`).
 * `assertCanSpend` lets a write check before its intent is recorded.
 */
function meteredFetch(send: typeof fetch, budget: number) {
  let requests = 0;
  let remaining: number | null = null;
  let resetAt = 0;
  const assertCanSpend = () => {
    if (requests >= budget) throw new InventoryError("limit_exceeded", 900);
    if (remaining !== null && remaining < GITHUB_RATE_RESERVE)
      throw new InventoryError(
        "rate_limited",
        Math.min(86_400, Math.max(60, Math.ceil((resetAt - Date.now()) / 1000))),
      );
  };
  const metered = (async (...args: Parameters<typeof fetch>) => {
    assertCanSpend();
    requests++;
    const response = await send(...args);
    const left = Number(response.headers.get("x-ratelimit-remaining") ?? Number.NaN);
    const reset = Number(response.headers.get("x-ratelimit-reset") ?? Number.NaN);
    if (Number.isFinite(left)) remaining = left;
    if (Number.isFinite(reset)) resetAt = reset * 1000;
    return response;
  }) as typeof fetch;
  return {
    metered,
    assertCanSpend,
    /** App-JWT calls draw on a different GitHub allowance than the installation token. */
    forgetRateLimit() {
      remaining = null;
    },
  };
}

type Settled = "owned" | "revoked" | "cleared" | "review";

/**
 * Reuses the inventory job. Only owner-verified identities drive outbound grants.
 *
 * Ownership ledger (GithubGrant.state): "applying"/"revoking" record intent before a GitHub
 * write, "owned"/"revoked" an acknowledged result. A failed write or a crash leaves the intent
 * behind; the next run settles it from what GitHub shows now, before deciding anything else:
 *
 * - applying, absent: the write never landed. The row is cleared and, if still wanted, the
 *   grant is applied again through the normal path.
 * - applying, present the way Keyway creates it (a direct_member invitation dated after the
 *   intent, a plain org member, a plain Team member): owned. An intent is only recorded after
 *   the same run saw the grant absent, so it appeared after Keyway's own write.
 * - applying, present any other way (org admin, other invitation role, an invitation older
 *   than the intent, Team maintainer): "review". Keyway neither adopts nor changes it.
 * - revoking: absent becomes revoked; present stays owned and is removed again if unwanted.
 * - review: re-read every run. Once the external grant is gone (an organization owner removes
 *   it, or the invitation expires) the row is cleared and normal reconciliation resumes. An
 *   operator may resolve it directly instead: delete the GithubGrant row to leave the access
 *   unmanaged, or set it to "owned" after confirming Keyway created it. An identity with a
 *   review row gets no writes; every other identity is still reconciled.
 */
export async function syncGithubMembership(
  db: Db,
  config: InventoryConfig,
  signal: AbortSignal,
  leaseValid: () => Promise<boolean>,
  send = fetch,
) {
  const org = config.SYNC_GITHUB_ORG ?? "";
  const base = `/orgs/${org}`;
  const identities = await db.externalIdentity.findMany({
    where: { provider: "GITHUB", user: { status: "ACTIVE", activatedAt: { not: null } } },
    include: { user: { select: { roles: { include: { role: true } } } } },
    take: 5001,
  });
  const grants = await db.githubGrant.findMany({
    where: { organization: org, state: { not: "revoked" } },
    take: 5001,
  });
  if (identities.length > 5000 || grants.length > 5000)
    throw new InventoryError("limit_exceeded", 900);
  const desired = new Map(identities.map((identity) => [identity.providerUserId, identity]));
  const ids = new Set([...desired.keys(), ...grants.map((row) => row.providerUserId)]);
  const meter = meteredFetch(send, githubRequestBudget(ids.size));
  const token = await githubInstallationToken(config, signal, "write", meter.metered);
  meter.forgetRateLimit();
  // The run's shared budget bounds these calls instead of the transport's default.
  const call = transport("https://api.github.com", signal, meter.metered, Number.POSITIVE_INFINITY);
  const invitations: z.infer<typeof invitationSchema>[] = [];
  for (let page = 1; page <= 50; page++) {
    const rows = z
      .array(invitationSchema)
      .max(100)
      .parse(await call(`${base}/invitations?per_page=100&page=${page}`, token));
    invitations.push(...rows);
    if (rows.length < 100) break;
    if (page === 50) throw new InventoryError("limit_exceeded", 900);
  }
  if (config.SYNC_GITHUB_ADMIN_TEAM) {
    z.object({ slug: z.literal(config.SYNC_GITHUB_ADMIN_TEAM) }).parse(
      await call(`${base}/teams/${config.SYNC_GITHUB_ADMIN_TEAM}`, token),
    );
  }
  let invited = 0,
    addedTeams = 0,
    removed = 0,
    reviews = 0;
  for (const id of ids) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
      throw new InventoryError("invalid_provider_response");
    const person = personSchema.parse(await call(`/user/${id}`, token));
    if (String(person.id) !== id) throw new InventoryError("account_mismatch");
    const identity = desired.get(id);
    const wanted = new Set(identity ? [""] : []);
    if (
      identity &&
      config.SYNC_GITHUB_ADMIN_TEAM &&
      identity.user.roles.some((row) => row.role.key === "admin")
    )
      wanted.add(config.SYNC_GITHUB_ADMIN_TEAM);
    const rawMembership = await call(
      `${base}/memberships/${person.login}`,
      token,
      undefined,
      "GET",
      true,
    );
    const membership = rawMembership === null ? null : membershipSchema.parse(rawMembership);
    const pending = invitations.find(
      (row) => row.login?.toLowerCase() === person.login.toLowerCase(),
    );
    const teams = new Map<string, z.infer<typeof teamMembershipSchema> | null>();
    const teamMembership = async (scope: string) => {
      if (!teams.has(scope)) {
        const raw = await call(
          `${base}/teams/${scope}/memberships/${person.login}`,
          token,
          undefined,
          "GET",
          true,
        );
        teams.set(scope, raw === null ? null : teamMembershipSchema.parse(raw));
      }
      return teams.get(scope) ?? null;
    };
    const key = (scope: string) => ({ organization: org, providerUserId: id, scope });

    // Settle intents an interrupted run left behind, from what GitHub shows now.
    let held = false;
    for (const grant of grants.filter((row) => row.providerUserId === id)) {
      if (grant.state === "owned") continue;
      let present: boolean, asPortalCreates: boolean;
      if (grant.scope === "") {
        const dated = pending?.created_at ? Date.parse(pending.created_at) : null;
        present = membership !== null || pending !== undefined;
        asPortalCreates =
          membership?.role !== "admin" &&
          (!pending ||
            (pending.role === "direct_member" &&
              (dated === null || dated >= grant.updatedAt.getTime() - CLOCK_SKEW_MS)));
      } else {
        const team = await teamMembership(grant.scope);
        present = team !== null;
        asPortalCreates = team?.role !== "maintainer";
      }
      const next: Settled = !present
        ? grant.state === "revoking"
          ? "revoked"
          : "cleared"
        : grant.state === "revoking" || (grant.state === "applying" && asPortalCreates)
          ? "owned"
          : "review";
      if (next === "review") held = true;
      if (next === grant.state) continue;
      const where = { organization_providerUserId_scope: key(grant.scope) };
      await db.$transaction([
        next === "cleared"
          ? db.githubGrant.delete({ where })
          : db.githubGrant.update({
              where,
              data: {
                state: next,
                ...(next === "owned" && grant.scope === "" && pending
                  ? { invitationId: pending.id }
                  : {}),
              },
            }),
        db.auditEvent.create({
          data: {
            action: `github.${grant.scope ? "team" : "member"}.${grant.state === "revoking" ? "remove" : "add"}`,
            targetType: "github-identity",
            targetId: id,
            outcome: next === "review" ? "review" : next === "cleared" ? "failure" : "success",
            detail: { organization: org, scope: grant.scope, settled: next },
          },
        }),
      ]);
    }
    if (held) {
      reviews++;
      continue;
    }
    const own = await db.githubGrant.findMany({
      where: { organization: org, providerUserId: id, state: { not: "revoked" } },
    });
    const orgGrant = own.find((row) => row.scope === "");
    // Stable IDs are resolved afresh; the cached username never selects the target.
    const mutate = async (
      scope: string,
      action: "add" | "remove",
      path: string,
      method: string,
      body?: object,
    ) => {
      if (signal.aborted || !(await leaseValid())) throw new InventoryError("lease_expired", 900);
      meter.assertCanSpend();
      const live = await db.externalIdentity.findUnique({
        where: { provider_providerUserId: { provider: "GITHUB", providerUserId: id } },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      const active = live?.user.status === "ACTIVE" && live.user.activatedAt !== null;
      const stillWanted = Boolean(
        active &&
        (scope === "" ||
          (scope === config.SYNC_GITHUB_ADMIN_TEAM &&
            live?.user.roles.some((row) => row.role.key === "admin"))),
      );
      if ((action === "add") !== stillWanted) throw new InventoryError("desired_state_changed", 60);
      await db.githubGrant.upsert({
        where: { organization_providerUserId_scope: key(scope) },
        create: { ...key(scope), username: person.login, state: "applying" },
        update: { username: person.login, state: action === "add" ? "applying" : "revoking" },
      });
      await db.auditEvent.create({
        data: {
          action: `github.${scope ? "team" : "member"}.${action}`,
          targetType: "github-identity",
          targetId: id,
          outcome: "pending",
          detail: { organization: org, scope },
        },
      });
      // A removal is idempotent; an unacknowledged addition is settled by the next run.
      const result = await call(path, token, body, method, action === "remove");
      const invitationId =
        scope === "" && action === "add" ? invitationSchema.parse(result).id : null;
      await db.$transaction([
        db.githubGrant.update({
          where: { organization_providerUserId_scope: key(scope) },
          data: { state: action === "add" ? "owned" : "revoked", invitationId },
        }),
        db.auditEvent.create({
          data: {
            action: `github.${scope ? "team" : "member"}.${action}`,
            targetType: "github-identity",
            targetId: id,
            outcome: "success",
            detail: { organization: org, scope },
          },
        }),
      ]);
    };
    if (identity && !membership && !pending) {
      await mutate("", "add", `${base}/invitations`, "POST", {
        invitee_id: person.id,
        role: "direct_member",
      });
      invited++;
      continue; // Team grants begin after the owner accepts the organization invitation.
    }
    for (const scope of new Set([...wanted, ...own.map((row) => row.scope)])) {
      const grant = own.find((row) => row.scope === scope);
      if (scope === "") {
        if (wanted.has(scope) || !grant) continue;
        if (membership?.role === "admin" || (pending && pending.role !== "direct_member")) {
          reviews++;
          continue;
        }
        // Only the exact invitation created by Keyway may be cancelled.
        if (pending && grant.invitationId !== pending.id) {
          reviews++;
          continue;
        }
        if (membership?.state === "active")
          await mutate("", "remove", `${base}/members/${person.login}`, "DELETE");
        else if (pending) await mutate("", "remove", `${base}/invitations/${pending.id}`, "DELETE");
        else
          await db.githubGrant.update({
            where: { organization_providerUserId_scope: key(scope) },
            data: { state: "revoked" },
          });
        removed++;
      } else {
        const team = await teamMembership(scope);
        if (wanted.has(scope) && !team && membership?.state === "active") {
          await mutate(scope, "add", `${base}/teams/${scope}/memberships/${person.login}`, "PUT", {
            role: "member",
          });
          addedTeams++;
        } else if (!wanted.has(scope) && grant) {
          if (team?.role === "maintainer") {
            reviews++;
            continue;
          }
          await mutate(
            scope,
            "remove",
            `${base}/teams/${scope}/memberships/${person.login}`,
            "DELETE",
          );
          removed++;
        }
      }
    }
    if (orgGrant && membership?.role === "admin") reviews++;
  }
  const snapshot = await collectGithub(org, token, signal, meter.metered, Number.POSITIVE_INFINITY);
  return { ...snapshot, membership: { invited, addedTeams, removed, reviews } };
}
