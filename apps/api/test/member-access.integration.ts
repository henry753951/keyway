// The member rule as the database applies it: the directory's member filter and the access
// state's query, on the same cases as the pure rule (`member-access-cases.ts`).
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { eligibleMembersWhere } from "../src/features/app-directory/directory.ts";
import { AccessIndex, type AccessState } from "../src/features/app-routes/gateway-access.ts";
import { readAccessContent } from "../src/features/gateway/access-state.ts";
import { createDb } from "../src/lib/db.ts";
import { admittedIn, memberCases } from "./member-access-cases.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);

const roleKeys = [
  ...new Set(memberCases.flatMap((item) => [...item.appRoles, ...item.user.roles])),
];
const roles = new Map<string, string>();
for (const key of roleKeys)
  roles.set(
    key,
    (await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } })).id,
  );

try {
  for (const [position, item] of memberCases.entries()) {
    const suffix = randomUUID().slice(0, 8);
    const app = await db.application.create({
      data: {
        slug: `member-case-${suffix}`,
        name: item.name,
        category: "Test",
        type: "FORWARD_AUTH",
        url: `https://case-${suffix}.apps.example.test/`,
        enabled: true,
        roles: { create: item.appRoles.map((key) => ({ roleId: roles.get(key)! })) },
      },
    });
    const route = await db.appRoute.create({
      data: {
        hostnameLabel: `case-${suffix}`,
        upstreamScheme: "http",
        upstreamHost: "10.20.0.46",
        upstreamPort: 5000 + position,
        sourceAllowlist: [],
        applicationId: app.id,
        // A sign-in route needs members (see the CHECK constraint); a public one may turn them off.
        accessMode: item.route.membersEnabled ? "SIGN_IN" : "PUBLIC",
        ...item.route,
      },
    });
    const user = await db.user.create({
      data: {
        username: `member-case-${suffix}`,
        email: `member-case-${suffix}@example.test`,
        displayName: "Case",
        status: item.user.status,
        mfaRecoveryRequired: item.user.mfaRecoveryRequired,
        roles: { create: item.user.roles.map((key) => ({ roleId: roles.get(key)! })) },
      },
    });
    const expiresAt = new Date(Date.now() + 600_000);
    const session = await db.session.create({
      data: { userId: user.id, tokenHash: randomUUID(), authMethod: "PASSKEY", expiresAt },
    });
    await db.gatewaySession.create({
      data: {
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        userId: user.id,
        routeId: route.id,
        sessionId: session.id,
        expiresAt,
      },
    });
    const admitted = admittedIn(item.expected);

    // The directory's filter.
    const where = eligibleMembersWhere({
      id: route.id,
      name: app.name,
      hostnameLabel: route.hostnameLabel,
      zone: route.zone,
      namespace: route.namespace,
      customHost: null,
      ingress: route.ingress,
      externalsEnabled: false,
      membersEnabled: route.membersEnabled,
      memberRolesOnly: route.memberRolesOnly,
      roles: item.appRoles,
    });
    const found = where ? await db.user.count({ where: { ...where, id: user.id } }) : 0;
    assert.equal(found === 1, admitted, `directory filter: ${item.name}`);

    // The access state as the agent reads it.
    const content = await readAccessContent(db, { fingerprint: "none" });
    const index = new AccessIndex({
      ...content,
      issuedAt: new Date().toISOString(),
    } as AccessState);
    assert.equal(
      index.admits(
        { id: route.id, access: { mode: "SIGN_IN", members: route.membersEnabled } },
        index.users.get(user.id),
      ),
      admitted,
      `access state: ${item.name}`,
    );
  }
  console.log(`member rule: ${memberCases.length} cases agree in the database`);
} finally {
  await db.$disconnect();
}
