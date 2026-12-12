import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { memberCanOpen } from "../src/features/app-directory/directory.ts";
import { previewAccess } from "../src/features/app-routes/access-preview.ts";
import { AccessIndex, type AccessState } from "../src/features/app-routes/gateway-access.ts";
import {
  accountActive,
  memberDecision,
  memberRule,
} from "../src/features/app-routes/member-access.ts";
import { accessContent } from "../src/features/gateway/access-state.ts";
import { admittedIn, memberCases } from "./member-access-cases.ts";

for (const item of memberCases) {
  const admitted = admittedIn(item.expected);

  test(`member rule: ${item.name}`, () => {
    const member = { active: accountActive(item.user), roles: item.user.roles };
    assert.equal(memberDecision(memberRule(item.route, item.appRoles), member), item.expected);
  });

  test(`agent, from the state the API builds: ${item.name}`, () => {
    const routeId = randomUUID();
    const userId = randomUUID();
    // The state's query keeps only active accounts (`accessContentIn`); the integration test
    // checks that filter against the database.
    const content = accessContent(
      1,
      {
        sessions: [],
        tokens: [],
        routes: [
          {
            id: routeId,
            memberRolesOnly: item.route.memberRolesOnly,
            application: { roles: item.appRoles.map((key) => ({ role: { key } })) },
          },
        ],
        users: accountActive(item.user)
          ? [
              {
                id: userId,
                username: "case",
                email: "case@example.test",
                displayName: "Case",
                roles: item.user.roles.map((key) => ({ role: { key } })),
              },
            ]
          : [],
      },
      null,
    );
    const index = new AccessIndex({
      ...content,
      issuedAt: new Date().toISOString(),
    } as AccessState);
    const route = {
      id: routeId,
      access: { mode: "SIGN_IN" as const, members: item.route.membersEnabled },
    };
    assert.equal(index.admits(route, index.users.get(userId)), admitted);
  });

  test(`directory: ${item.name}`, () => {
    assert.equal(memberCanOpen({ ...item.route, roles: item.appRoles }, item.user), admitted);
  });

  test(`access preview: ${item.name}`, () => {
    const preview = previewAccess(
      {
        enabled: true,
        access: { mode: "SIGN_IN", members: item.route.membersEnabled },
        rules: [],
      },
      item.route.memberRolesOnly ? item.appRoles : null,
      { kind: "member", active: accountActive(item.user), roles: item.user.roles },
      "/",
      "GET",
    );
    assert.equal(preview.outcome, admitted ? "allowed" : "denied");
    assert.ok(preview.reasons.includes(item.expected));
  });
}
