import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyGithubPeople,
  GITHUB_INVITATION_TTL_MS,
} from "../src/features/inventory/github-people.ts";

const now = new Date("2026-11-27T00:00:00.000Z");
const day = 24 * 60 * 60_000;
const ago = (days: number) => new Date(now.getTime() - days * day);
const identity = (id: string, status = "ACTIVE", verified = true) => ({
  providerUserId: id,
  username: `linked-${id}`,
  user: {
    id: `00000000-0000-4000-8000-00000000000${id.at(-1)}`,
    displayName: `Person ${id}`,
    email: `person-${id}@example.invalid`,
    status,
    activatedAt: verified ? ago(30) : null,
  },
});
const grant = (id: string, state: string, updatedAt = ago(1), scope = "") => ({
  providerUserId: id,
  scope,
  username: `granted-${id}`,
  state,
  invitationId: scope ? null : 900,
  updatedAt,
});
const member = (id: string, teams: string[] = []) => ({
  id,
  login: `member-${id}`,
  profileUrl: `https://github.com/member-${id}`,
  teams,
});

test("each person gets the status the next membership run acts on", () => {
  const people = classifyGithubPeople({
    membership: true,
    now,
    identities: [
      identity("1"),
      identity("2"),
      identity("3"),
      identity("4"),
      identity("5"),
      identity("6", "DISABLED"),
      identity("7", "ACTIVE", false),
      identity("8"),
      identity("9"),
    ],
    grants: [
      grant("1", "owned"),
      grant("2", "owned", ago(2)),
      grant("3", "owned", ago(8)),
      grant("4", "review"),
      grant("5", "owned"),
      grant("5", "applying", ago(0), "administrator"),
      grant("6", "owned"),
      grant("10", "revoked", ago(3)),
    ],
    members: [member("1", ["administrator"]), member("6"), member("8"), member("11")],
  });
  const status = Object.fromEntries(people.map((person) => [person.githubId, person.status]));
  assert.deepEqual(status, {
    "1": "member",
    "2": "invited",
    "3": "expired",
    "4": "review",
    "5": "unfinished",
    "6": "leaving",
    "7": "inactive",
    "8": "unmanaged",
    "9": "waiting",
    "10": "removed",
    "11": "outside",
  });
  assert.deepEqual(
    people.map((person) => person.status).slice(0, 3),
    ["review", "unfinished", "expired"],
    "rows needing attention come first",
  );
  const invited = people.find((person) => person.githubId === "2")!;
  assert.equal(invited.since, ago(2).toISOString());
  assert.equal(
    invited.expiresAt,
    new Date(ago(2).getTime() + GITHUB_INVITATION_TTL_MS).toISOString(),
  );
  assert.equal(invited.login, "granted-2");
  const admin = people.find((person) => person.githubId === "1")!;
  assert.deepEqual(admin.teams, ["administrator"]);
  assert.equal(admin.login, "member-1", "the snapshot's login is the current one");
  assert.equal(people.find((person) => person.githubId === "11")!.account, null);
});

test("without membership sync nothing is reported as leaving", () => {
  const people = classifyGithubPeople({
    membership: false,
    now,
    identities: [identity("1", "DISABLED"), identity("2")],
    grants: [grant("1", "owned")],
    members: [member("1")],
  });
  assert.deepEqual(
    people.map((person) => [person.githubId, person.status]),
    [
      ["2", "waiting"],
      ["1", "member"],
    ],
  );
});

test("no snapshot yet still lists linked people", () => {
  const people = classifyGithubPeople({
    membership: true,
    now,
    identities: [identity("1")],
    grants: [],
    members: null,
  });
  assert.deepEqual(
    people.map((person) => [person.login, person.status]),
    [["linked-1", "waiting"]],
  );
});
