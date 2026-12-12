// "Needs a NAS account" is a property of the application: the NAS app gets it when created,
// administrators may set it on other OIDC apps, and it decides who sees the app.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "https://keyway.example.test",
  OTP_SECRET: randomBytes(32).toString("hex"),
  NAS_SYNC_ENABLED: "false",
  // Single sign-on settings for the recreated NAS app.
  OIDC_ISSUER: "https://keyway.example.test",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({
    keys: [
      {
        ...generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }),
        kid: "nas-app-check",
      },
      {
        ...generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" }),
        kid: "nas-app-check-rsa",
      },
    ],
  }),
});
const api = createApp({ db, config });
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });

async function account(role: string, nas: boolean) {
  const suffix = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      username: `nas-app-${suffix}`,
      email: `nas-app-${suffix}@example.test`,
      displayName: "NAS app check",
      activatedAt: new Date(),
      status: "ACTIVE",
      nasTier: nas ? "MEMBER" : null,
      roles: { create: { role: { connect: { key: role } } } },
    },
  });
  if (nas)
    await db.nasAccount.create({
      data: {
        userId: user.id,
        username: `kw_${suffix}`,
        nasUid: 4000 + Math.floor(Math.random() * 1000),
        tier: "MEMBER",
        status: "ACTIVE",
        passwordSetAt: new Date(),
      },
    });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}
const request = (path: string, token: string, method = "GET", body?: object) =>
  api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const admin = await account("admin", false);
const withNas = await account("member", true);
const withoutNas = await account("member", false);

async function create(slug: string, oidcClientId: string) {
  const response = await request("/admin/apps", admin, "POST", {
    slug,
    name: slug,
    category: "Test",
    type: "OIDC",
    url: `https://${slug}.example.test/`,
    oidcClientId,
    roles: ["member"],
  });
  assert.equal(response.status, 201, await response.clone().text());
  const { id } = (await response.json()) as { id: string };
  return db.application.update({ where: { id }, data: { enabled: true } });
}
const nas = await create("nas", config.NAS_OIDC_CLIENT_ID);
const drive = await create("drive", "drive-client");
assert.equal(nas.requiresNasAccount, true, "the NAS app needs a NAS account");
assert.equal(drive.requiresNasAccount, false, "other apps do not, until an admin says so");

const visible = async (token: string) =>
  ((await (await request("/apps", token)).json()) as { slug: string }[])
    .map((app) => app.slug)
    .sort();
assert.deepEqual(await visible(withNas), ["drive", "nas"]);
assert.deepEqual(await visible(withoutNas), ["drive"]);

// Only administrators set it, only on OIDC apps, and never off on the NAS app.
const set = (id: string, token: string, value: boolean) =>
  request(`/admin/apps/${id}`, token, "PATCH", { requiresNasAccount: value });
assert.equal((await set(nas.id, admin, false)).status, 409);
const changed = await set(drive.id, admin, true);
assert.equal(changed.status, 200);
assert.equal(((await changed.json()) as { requiresNasAccount: boolean }).requiresNasAccount, true);
assert.deepEqual(await visible(withNas), ["drive", "nas"]);
assert.deepEqual(await visible(withoutNas), []);

// Deleting the NAS app is never refused; the impact says how to get sign-in back.
type Overview = { app: { id: string } | null; appDeletedAt: string | null; ssoMissing: string[] };
const overview = async () => (await (await request("/admin/nas", admin)).json()) as Overview;
assert.equal((await overview()).appDeletedAt, null, "present, so nothing was deleted");
// The page names the server settings sign-in still needs, before anyone presses the row.
assert.deepEqual((await overview()).ssoMissing, ["NAS_DSM_URL"]);
const impact = (await (await request(`/admin/apps/${nas.id}/deletion`, admin)).json()) as {
  warnings: string[];
};
assert.ok(impact.warnings.some((line) => line.includes("重新建立 NAS 登入")));
assert.ok(impact.warnings.some((line) => line.includes("Client secret")));
const deleted = await request(`/admin/apps/${nas.id}/delete`, admin, "POST", {});
assert.equal(deleted.status, 200, await deleted.clone().text());
const missing = await overview();
assert.equal(missing.app, null);
assert.ok(missing.appDeletedAt, "the NAS page knows it was deleted");
assert.deepEqual(await visible(withNas), ["drive"]);

// 重新建立 NAS 登入 sends what the first setup sends (admin-settings.tsx): slug nas, the NAS
// client ID, and the server marks it as needing a NAS account.
const recreated = await request("/admin/apps", admin, "POST", {
  slug: "nas",
  name: "NAS",
  description: "Synology DSM",
  category: "Test",
  type: "OIDC",
  url: "https://nas.example.test/",
  oidcClientId: config.NAS_OIDC_CLIENT_ID,
  roles: ["member", "admin"],
  directoryRoles: ["member", "admin"],
  protocolSettings: {
    type: "OIDC",
    redirectUris: ["https://nas.example.test/"],
    postLogoutRedirectUris: [],
    authMethod: "client_secret_basic",
    signingAlgorithm: "RS256",
    scopes: ["openid", "profile", "email"],
    pkceRequired: false,
  },
});
assert.equal(recreated.status, 201, await recreated.clone().text());
const again = await db.application.findUniqueOrThrow({
  where: { id: ((await recreated.json()) as { id: string }).id },
});
assert.equal(again.requiresNasAccount, true);
assert.equal(again.oidcClientId, config.NAS_OIDC_CLIENT_ID);
assert.equal(again.enabled, false, "a recreated app waits for DSM's new secret");
const sso = await db.applicationSso.findUniqueOrThrow({ where: { applicationId: again.id } });
assert.ok(sso.secretCiphertext, "a new client secret for DSM");
const back = await overview();
assert.equal(back.app?.id, again.id);
assert.equal(back.appDeletedAt, null);

console.log(
  "NAS app: flag on create, admin-only change, directory follows the NAS account, recreate after delete",
);
await db.$disconnect();
