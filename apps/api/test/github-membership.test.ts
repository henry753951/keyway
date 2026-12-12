import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  GITHUB_BUDGET_CAP,
  githubRequestBudget,
  syncGithubMembership,
} from "../src/features/inventory/github-membership.ts";
import { readInventoryConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

type Grant = {
  organization: string;
  providerUserId: string;
  scope: string;
  username: string;
  state: string;
  invitationId: number | null;
  updatedAt: Date;
};

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const config = readInventoryConfig({
  DATABASE_URL: "postgresql://localhost:5432/unused_test",
  SYNC_GITHUB_APP_ID: "1",
  SYNC_GITHUB_ORG: "example-org",
  SYNC_GITHUB_INSTALLATION_ID: "2",
  SYNC_GITHUB_PRIVATE_KEY_PEM: keys.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
});
const signal = new AbortController().signal;

/** Just enough of Prisma for the membership job, kept in memory. */
function fakeDb(linked: number[], grants: Grant[] = []) {
  const identity = (id: number) => ({
    provider: "GITHUB",
    providerUserId: String(id),
    user: { status: "ACTIVE", activatedAt: new Date(), roles: [] },
  });
  const audits: { outcome: string; detail: unknown }[] = [];
  const find = (key: { providerUserId: string; scope: string }) =>
    grants.findIndex((row) => row.providerUserId === key.providerUserId && row.scope === key.scope);
  type Where = { where: { organization_providerUserId_scope: Grant } };
  const db = {
    externalIdentity: {
      findMany: async () => linked.map(identity),
      findUnique: async ({ where }: { where: { provider_providerUserId: Grant } }) =>
        linked.includes(Number(where.provider_providerUserId.providerUserId))
          ? identity(Number(where.provider_providerUserId.providerUserId))
          : null,
    },
    githubGrant: {
      findMany: async ({ where }: { where: { providerUserId?: string } }) =>
        grants.filter(
          (row) =>
            row.state !== "revoked" &&
            (!where.providerUserId || row.providerUserId === where.providerUserId),
        ),
      upsert: async ({
        where,
        create,
        update,
      }: Where & { create: Omit<Grant, "invitationId" | "updatedAt">; update: object }) => {
        const index = find(where.organization_providerUserId_scope);
        if (index < 0) grants.push({ invitationId: null, ...create, updatedAt: new Date() });
        else Object.assign(grants[index]!, update, { updatedAt: new Date() });
      },
      update: async ({ where, data }: Where & { data: object }) => {
        const index = find(where.organization_providerUserId_scope);
        assert.ok(index >= 0, "updates an existing grant");
        Object.assign(grants[index]!, data, { updatedAt: new Date() });
      },
      delete: async ({ where }: Where) => {
        grants.splice(find(where.organization_providerUserId_scope), 1);
      },
    },
    auditEvent: {
      create: async ({ data }: { data: { outcome: string; detail: unknown } }) => {
        audits.push(data);
      },
    },
    $transaction: (steps: Promise<unknown>[]) => Promise.all(steps),
  } as unknown as Db;
  return { db, grants, audits };
}

type Fixture = {
  members?: Set<number>;
  invitations?: { id: number; login: string; role: string; created_at?: string }[];
  remaining?: number;
};
function github({ members = new Set(), invitations = [], remaining }: Fixture) {
  const writes: string[] = [];
  let requests = 0;
  const send = (async (input, init) => {
    requests++;
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    const headers: Record<string, string> =
      remaining === undefined || path.startsWith("/app/")
        ? {}
        : {
            "x-ratelimit-remaining": String(remaining),
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800),
          };
    if (path === "/app/installations/2")
      return Response.json({ account: { login: "example-org" }, target_type: "Organization" });
    if (path.endsWith("/access_tokens"))
      return Response.json({ token: "fixture", permissions: { members: "write" } });
    if (method !== "GET") {
      writes.push(`${method} ${path}`);
      const body = JSON.parse(String(init?.body ?? "{}")) as { invitee_id?: number };
      const invitation = {
        id: 900 + (body.invitee_id ?? 0),
        login: `user-${body.invitee_id}`,
        role: "direct_member",
      };
      invitations.push(invitation);
      return Response.json(invitation);
    }
    if (path.startsWith("/user/")) {
      const id = Number(path.split("/").at(-1));
      return Response.json({ id, login: `user-${id}` }, { headers });
    }
    if (path.endsWith("/invitations")) return Response.json(invitations, { headers });
    if (path.includes("/memberships/")) {
      const id = Number(path.split("-").at(-1));
      return members.has(id)
        ? Response.json({ role: "member", state: "active" }, { headers })
        : new Response(null, { status: 404, headers });
    }
    if (path.endsWith("/teams")) return Response.json([], { headers });
    if (path.endsWith("/members"))
      return Response.json(
        [...members].map((id) => ({ id, login: `user-${id}` })),
        { headers },
      );
    throw new Error(`unexpected fixture endpoint ${path}`);
  }) as typeof fetch;
  return { send, writes, requests: () => requests };
}

const ids = (count: number) => Array.from({ length: count }, (_, index) => 1001 + index);

test("the request budget grows with linked identities and has a hard cap", () => {
  assert.ok(githubRequestBudget(0) >= 100, "never below the previous fixed budget");
  assert.ok(githubRequestBudget(60) > githubRequestBudget(45));
  assert.equal(githubRequestBudget(1_000_000), GITHUB_BUDGET_CAP);
});

test("sixty linked members reconcile in one run", async () => {
  const linked = ids(60);
  const { db } = fakeDb(linked);
  const gh = github({ members: new Set(linked) });
  const result = await syncGithubMembership(db, config, signal, async () => true, gh.send);
  assert.ok(gh.requests() > 100, `more than the old fixed budget, used ${gh.requests()}`);
  assert.equal(gh.writes.length, 0);
  assert.equal(result.members.length, 60);
  assert.deepEqual(result.membership, { invited: 0, addedTeams: 0, removed: 0, reviews: 0 });
});

test("a run stops before GitHub's own allowance is exhausted", async () => {
  const linked = ids(3);
  const { db, grants } = fakeDb(linked);
  const gh = github({ remaining: 40 });
  await assert.rejects(
    syncGithubMembership(db, config, signal, async () => true, gh.send),
    (error: { code: string; retryAfter: number }) =>
      error.code === "rate_limited" && error.retryAfter > 1700 && error.retryAfter <= 1800,
  );
  assert.equal(gh.writes.length, 0, "no write starts once the reserve is reached");
  assert.equal(grants.length, 0, "no intent is recorded either");
});

test("interrupted grants settle from GitHub state instead of blocking every later run", async () => {
  const intent = new Date(Date.now() - 60_000);
  const grant = (providerUserId: string, state: string, invitationId: number | null = null) => ({
    organization: "example-org",
    providerUserId,
    scope: "",
    username: `user-${providerUserId}`,
    state,
    invitationId,
    updatedAt: intent,
  });
  // 1001: write never landed. 1002: landed, then the worker died. 1003: an invitation that
  // predates Keyway's intent. 1004: an unlinked member whose removal was interrupted and done.
  const { db, grants, audits } = fakeDb(
    [1001, 1002, 1003],
    [
      grant("1001", "applying"),
      grant("1002", "applying"),
      grant("1003", "applying"),
      grant("1004", "revoking"),
    ],
  );
  const gh = github({
    invitations: [
      { id: 902, login: "user-1002", role: "direct_member", created_at: new Date().toISOString() },
      {
        id: 77,
        login: "user-1003",
        role: "direct_member",
        created_at: new Date(intent.getTime() - 3_600_000).toISOString(),
      },
    ],
  });
  const result = await syncGithubMembership(db, config, signal, async () => true, gh.send);
  const state = (id: string) => grants.find((row) => row.providerUserId === id);
  assert.deepEqual(gh.writes, ["POST /orgs/example-org/invitations"], "only 1001 is re-invited");
  assert.equal(state("1001")?.state, "owned");
  assert.equal(state("1001")?.invitationId, 1901);
  assert.equal(state("1002")?.state, "owned");
  assert.equal(state("1002")?.invitationId, 902, "the observed Keyway invitation is recorded");
  assert.equal(state("1003")?.state, "review", "an older invitation is never adopted");
  assert.equal(state("1004")?.state, "revoked");
  assert.deepEqual(result.membership, { invited: 1, addedTeams: 0, removed: 0, reviews: 1 });
  assert.ok(audits.some((row) => row.outcome === "review"));

  // Review is not a lockout: it waits while GitHub still shows the grant, then clears.
  const again = await syncGithubMembership(db, config, signal, async () => true, gh.send);
  assert.equal(again.membership.reviews, 1);
  assert.equal(gh.writes.length, 1, "the reviewed identity gets no writes");
  const removedByOwner = github({
    invitations: [
      { id: 902, login: "user-1002", role: "direct_member" },
      { id: 1901, login: "user-1001", role: "direct_member" },
    ],
  });
  assert.equal(state("1003")?.state, "review");
  const cleared = await syncGithubMembership(
    db,
    config,
    signal,
    async () => true,
    removedByOwner.send,
  );
  assert.deepEqual(removedByOwner.writes, ["POST /orgs/example-org/invitations"]);
  assert.equal(state("1003")?.state, "owned", "re-invited normally after review cleared");
  assert.equal(cleared.membership.reviews, 0);
});
