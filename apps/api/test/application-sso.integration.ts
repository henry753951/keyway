import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as saml from "samlify";
import { createApp } from "../src/app.ts";
import { ssoSettingsSchema, ssoViewSchema } from "../src/features/application-sso/contracts.ts";
import {
  loadOidcClient,
  oidcClientVersions,
  prepareSettings,
  serviceProvider,
} from "../src/features/application-sso/settings.ts";
import { createOidcProvider } from "../src/idp/oidc.ts";
import { oidcAdapter } from "../src/idp/oidc-adapter.ts";
import { createSamlServer } from "../src/idp/saml.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
assert.equal(await db.user.count(), 0, "Use an empty isolated SSO test database");
const suffix = randomUUID().slice(0, 8);
const storageKey = randomBytes(32);
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const legacySecret = randomBytes(32).toString("hex");
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "https://keyway.example.test",
  OTP_SECRET: randomBytes(32).toString("hex"),
  OIDC_ISSUER: "https://keyway.example.test",
  OIDC_STORAGE_KEY: storageKey.toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({
    keys: [{ ...privateKey.export({ format: "jwk" }), kid: "sso-test" }],
  }),
  SAML_ISSUER: "https://keyway.example.test",
  NAS_SYNC_ENABLED: "false",
  OIDC_CLIENTS_JSON: JSON.stringify([
    {
      client_id: "legacy-other",
      redirect_uris: ["https://other.example.test/callback"],
      token_endpoint_auth_method: "client_secret_basic",
      client_secret: legacySecret,
      id_token_signed_response_alg: "ES256",
    },
  ]),
});
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
const users: string[] = [];
const apps: string[] = [];
const artifacts: string[] = [];
const directory = mkdtempSync(join(tmpdir(), "keyway-sso-check-"));
let samlServer: ReturnType<typeof createSamlServer> | undefined;
const api = createApp({ db, config });
async function account(role: string, fresh = true) {
  const user = await db.user.create({
    data: {
      username: `sso-${role}-${users.length}-${suffix}`,
      email: `sso-${users.length}-${suffix}@example.test`,
      displayName: "SSO check",
      activatedAt: new Date(),
      status: "ACTIVE",
      roles: { create: { role: { connect: { key: role } } } },
    },
  });
  users.push(user.id);
  return { user, token: await signedIn(user.id, fresh) };
}
async function signedIn(userId: string, fresh = true) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - (fresh ? 0 : 600_000)),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}
function request(
  path: string,
  token: string,
  method = "GET",
  body?: object,
  origin = config.PUBLIC_ORIGIN,
) {
  return api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const settings = ssoSettingsSchema.parse({
  type: "OIDC",
  redirectUris: ["https://nas.example.test/webman/login.cgi"],
  authMethod: "client_secret_basic",
  signingAlgorithm: "ES256",
  scopes: ["openid", "profile", "email"],
});
try {
  const admin = await account("admin");
  const member = await account("member");
  const stale = await account("admin", false);
  const nasPath = `/admin/users/${member.user.id}`;
  const assignment = { nasTier: "MEMBER", expectedNasTier: null };
  assert.equal((await request("/me/nas", "")).status, 401);
  assert.equal((await request("/admin/nas", member.token)).status, 403);
  assert.equal((await request(nasPath, member.token, "PATCH", assignment)).status, 403);
  assert.equal((await request(nasPath, stale.token, "PATCH", assignment)).status, 403);
  const granted = await request(nasPath, admin.token, "PATCH", assignment);
  assert.equal(granted.status, 200);
  assert.equal(((await granted.json()) as { nasTier: string }).nasTier, "MEMBER");
  const desired = await db.user.findUniqueOrThrow({ where: { id: member.user.id } });
  assert.equal(desired.nasTier, "MEMBER");
  assert.ok(desired.nasAccessUpdatedAt);
  assert.equal(
    await db.nasAccount.count({ where: { userId: member.user.id } }),
    0,
    "sync-off records intent without provisioning",
  );
  assert.equal(
    ((await (await request("/admin/nas", admin.token)).json()) as { automaticSync: boolean })
      .automaticSync,
    false,
  );
  assert.equal(
    (await request("/me/nas", member.token)).status,
    401,
    "NAS policy update revokes existing sessions",
  );
  member.token = await signedIn(member.user.id);
  const nas = await db.nasAccount.create({
    data: {
      userId: member.user.id,
      username: `kw_test_${suffix}`,
      nasUid: 1033,
      tier: "MEMBER",
      status: "ACTIVE",
    },
  });
  const ownNas = await request("/me/nas", member.token);
  assert.equal(ownNas.headers.get("cache-control"), "private, no-store");
  assert.equal(
    ((await ownNas.json()) as { account: { userId: string } }).account.userId,
    member.user.id,
  );
  const nasPassword = randomBytes(32).toString("base64url");
  assert.equal(
    (
      await request("/me/nas/password", member.token, "PUT", {
        version: nas.version,
        password: nasPassword,
        userId: admin.user.id,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/me/nas/password", member.token, "PUT", {
        version: nas.version,
        password: nasPassword,
      })
    ).status,
    503,
  );
  assert.ok(
    !JSON.stringify(await db.auditEvent.findMany({ where: { actorId: member.user.id } })).includes(
      nasPassword,
    ),
  );
  assert.equal(
    (await request(nasPath, admin.token, "PATCH", { nasTier: null, expectedNasTier: "MEMBER" }))
      .status,
    200,
  );
  assert.equal((await request("/me/nas", member.token)).status, 401);
  member.token = await signedIn(member.user.id);
  const deniedPassword = await request("/me/nas/password", member.token, "PUT", {
    version: nas.version,
    password: nasPassword,
  });
  assert.equal(deniedPassword.status, 403);
  assert.deepEqual(await deniedPassword.json(), { error: "nas_account_disabled" });
  assert.deepEqual(
    await db.nasAccount.findUniqueOrThrow({ where: { userId: member.user.id } }),
    nas,
    "sync-off revocation preserves the observed account binding",
  );
  assert.equal(
    (await request(nasPath, admin.token, "PATCH", { nasTier: "MEMBER", expectedNasTier: null }))
      .status,
    200,
  );
  assert.equal((await request("/me/nas", member.token)).status, 401);
  member.token = await signedIn(member.user.id);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: member.user.id } })).nasTier,
    "MEMBER",
  );
  assert.deepEqual(
    await db.nasAccount.findUniqueOrThrow({ where: { userId: member.user.id } }),
    nas,
  );
  const base = {
    slug: `nas-${suffix}`,
    name: "NAS check",
    category: "Infrastructure",
    type: "OIDC",
    url: "https://nas.example.test",
    roles: ["admin"],
  };
  assert.equal(
    (await request("/admin/apps", stale.token, "POST", { ...base, protocolSettings: settings }))
      .status,
    403,
  );
  const created = await request("/admin/apps", admin.token, "POST", {
    ...base,
    protocolSettings: settings,
  });
  assert.equal(created.status, 201);
  const entry = (await created.json()) as { id: string };
  apps.push(entry.id);
  const app = await db.application.findUniqueOrThrow({
    where: { id: entry.id },
    include: { sso: true },
  });
  assert.ok(app.oidcClientId);
  assert.equal(app.enabled, false);
  assert.ok(app.sso);
  const path = `/admin/apps/${app.id}/sso`;
  assert.equal((await request(path, member.token)).status, 404, "admin-managed apps stay hidden");
  assert.equal((await request(`${path}/secret`, stale.token, "POST", { version: 1 })).status, 403);
  assert.equal(
    (await request(`${path}/secret`, admin.token, "POST", { version: 1 }, "https://evil.invalid"))
      .status,
    403,
  );
  const response = await request(path, admin.token);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const visible = ssoViewSchema.parse(await response.json());
  assert.equal(visible.source, "database");
  const secretResponse = await request(`${path}/secret`, admin.token, "POST", { version: 1 });
  assert.equal(secretResponse.status, 200);
  assert.equal(secretResponse.headers.get("cache-control"), "private, no-store");
  const original = ((await secretResponse.json()) as { secret: string }).secret;
  assert.ok(original.length >= 43);
  assert.ok(app.sso.secretCiphertext);
  assert.ok(!app.sso.secretCiphertext.includes(original));
  assert.ok(!JSON.stringify(visible).includes(original));
  assert.ok(!(await (await request("/admin/apps", admin.token)).text()).includes(original));
  assert.equal(
    (await request(`/admin/apps/${app.id}/enable`, admin.token, "POST", {})).status,
    200,
  );
  const provider = createOidcProvider(config, db);
  assert.equal(
    (await provider.Client.find(app.oidcClientId))?.clientSecret,
    original,
    "Actual provider loads the created client",
  );
  assert.equal((await provider.Client.find(app.oidcClientId))?.metadata().require_pkce, true);
  // Compatibility is per confidential client; omitted legacy settings still enforce PKCE.
  await db.applicationSso.update({
    where: { applicationId: app.id },
    data: { settings: { ...settings, pkceRequired: false } },
  });
  assert.equal((await provider.Client.find(app.oidcClientId))?.metadata().require_pkce, false);
  await db.applicationSso.update({ where: { applicationId: app.id }, data: { settings } });
  const adapter = oidcAdapter(db, storageKey, config)("AuthorizationCode");
  const artifact = `sso-code-${suffix}`;
  artifacts.push(artifact);
  await adapter.upsert(artifact, { clientId: app.oidcClientId }, 60);
  assert.ok(await adapter.find(artifact));
  const rotated = await request(`${path}/rotate`, admin.token, "POST", { version: 1 });
  assert.equal(rotated.status, 200);
  const afterRotate = ssoViewSchema.parse(await rotated.json());
  assert.equal(afterRotate.version, 2);
  const newSecret = (
    (await (await request(`${path}/secret`, admin.token, "POST", { version: 2 })).json()) as {
      secret: string;
    }
  ).secret;
  assert.notEqual(newSecret, original);
  assert.equal(
    (await provider.Client.find(app.oidcClientId))?.clientSecret,
    newSecret,
    "No restart or stale client cache after rotation",
  );
  assert.equal(await adapter.find(artifact), undefined, "Rotation invalidates earlier artifacts");
  assert.equal((await request(path, admin.token, "PUT", { version: 1, settings })).status, 409);
  assert.equal(
    (
      await request(path, admin.token, "PUT", {
        version: 2,
        settings: { ...settings, redirectUris: ["https://*.invalid/cb"] },
      })
    ).status,
    400,
  );
  const legacy = await db.application.create({
    data: {
      slug: `other-${suffix}`,
      name: "Existing client",
      category: "Test",
      type: "OIDC",
      oidcClientId: "legacy-other",
      enabled: true,
      url: "https://other.example.test",
    },
  });
  apps.push(legacy.id);
  assert.equal((await provider.Client.find("legacy-other"))?.clientSecret, legacySecret);
  const revoke = await request(`${path}/revoke`, admin.token, "POST", { version: 2 });
  assert.equal(revoke.status, 200);
  assert.equal((await db.application.findUniqueOrThrow({ where: { id: app.id } })).enabled, false);
  assert.equal(await loadOidcClient(db, config, app.oidcClientId), undefined);
  assert.equal((await request(`${path}/secret`, admin.token, "POST", { version: 3 })).status, 409);
  assert.equal(
    (await request(`/admin/apps/${app.id}/enable`, admin.token, "POST", {})).status,
    400,
  );
  assert.equal(
    (await provider.Client.find("legacy-other"))?.clientSecret,
    legacySecret,
    "Other clients remain unchanged",
  );
  assert.equal((await request(`${path}/rotate`, admin.token, "POST", { version: 3 })).status, 200);
  assert.equal(
    (await request(`/admin/apps/${app.id}/enable`, admin.token, "POST", {})).status,
    200,
  );
  // A request authenticated before another administrator rotates cannot mint current-version artifacts.
  await oidcClientVersions.run(new Map(), async () => {
    assert.ok(await loadOidcClient(db, config, app.oidcClientId!));
    await db.applicationSso.update({
      where: { applicationId: app.id },
      data: { version: { increment: 1 } },
    });
    await assert.rejects(adapter.upsert(artifact, { clientId: app.oidcClientId! }, 60));
  });

  const keyPath = join(directory, "sp.key");
  const certPath = join(directory, "sp.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-subj",
      "/CN=sso-check-sp",
    ],
    { stdio: "ignore" },
  );
  const sp = saml.ServiceProvider({
    entityID: "https://nas.example.test/sp",
    privateKey: readFileSync(keyPath, "utf8"),
    signingCert: readFileSync(certPath, "utf8"),
    authnRequestsSigned: true,
    wantAssertionsSigned: true,
    assertionConsumerService: [
      {
        Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
        Location: "https://nas.example.test/acs",
      },
    ],
  });
  const samlSettings = ssoSettingsSchema.parse({
    type: "SAML",
    spMetadata: sp.getMetadata(),
    nameId: "username",
    encrypted: false,
  });
  assert.equal(samlSettings.type, "SAML");
  if (samlSettings.type !== "SAML") throw Error("Unexpected protocol");
  assert.throws(() =>
    serviceProvider({
      ...samlSettings,
      spMetadata: '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + sp.getMetadata(),
    }),
  );
  const samlCreated = await request("/admin/apps", admin.token, "POST", {
    ...base,
    slug: `saml-${suffix}`,
    type: "SAML",
    protocolSettings: samlSettings,
  });
  assert.equal(samlCreated.status, 201, await samlCreated.clone().text());
  const samlApp = (await samlCreated.json()) as { id: string; slug: string };
  apps.push(samlApp.id);
  const samlPath = `/admin/apps/${samlApp.id}/sso`;
  const samlView = ssoViewSchema.parse(await (await request(samlPath, admin.token)).json());
  await assert.rejects(
    prepareSettings(
      { ...config, SAML_ISSUER: undefined, OIDC_ISSUER: undefined },
      await db.application.findUniqueOrThrow({ where: { id: samlApp.id } }),
      samlSettings,
      null,
    ),
    /saml_not_configured/,
  );
  assert.ok(samlView.certificatePem && samlView.metadataXml);
  assert.equal(
    new X509Certificate(samlView.certificatePem).publicKey.asymmetricKeyDetails?.modulusLength,
    3072,
  );
  assert.ok(!JSON.stringify(samlView).includes("PRIVATE KEY"));
  assert.equal(
    (await request(`${samlPath}/secret`, admin.token, "POST", { version: 1 })).status,
    409,
  );
  assert.equal(
    (await request(`/admin/apps/${samlApp.id}/enable`, admin.token, "POST", {})).status,
    200,
  );
  samlServer = createSamlServer(config, db);
  await new Promise<void>((resolve) => samlServer!.listen(0, "127.0.0.1", resolve));
  const address = samlServer.address();
  assert.ok(address && typeof address !== "string");
  const transport = `http://127.0.0.1:${address.port}`;
  const metadataResponse = await fetch(`${transport}/metadata/${samlApp.slug}`);
  assert.equal(metadataResponse.status, 200);
  const idp = saml.IdentityProvider({ metadata: await metadataResponse.text() });
  const login = sp.createLoginRequest(idp, "redirect");
  const target = new URL(login.context);
  const headers = {
    cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${admin.token}`,
    origin: config.SAML_ISSUER!,
  };
  assert.equal(
    (await fetch(`${transport}${target.pathname}${target.search}`, { headers })).status,
    200,
  );
  const completed = await fetch(
    `${transport}/sso/${samlApp.slug}?requestId=${encodeURIComponent(login.id)}`,
    { method: "POST", headers },
  );
  assert.equal(completed.status, 200);
  const encoded = /name="SAMLResponse" value="([^"]+)"/.exec(await completed.text())?.[1];
  assert.ok(encoded);
  const parsed = await sp.parseLoginResponse(idp, "post", { body: { SAMLResponse: encoded } });
  assert.equal(parsed.extract.nameID, admin.user.username);
  const rotatedCert = await request(`${samlPath}/rotate`, admin.token, "POST", { version: 1 });
  assert.equal(rotatedCert.status, 200);
  const updatedCert = ssoViewSchema.parse(await rotatedCert.json());
  assert.notEqual(updatedCert.certificateFingerprint, samlView.certificateFingerprint);
  const rotatedMetadata = await fetch(`${transport}/metadata/${samlApp.slug}`);
  assert.equal(rotatedMetadata.headers.get("cache-control"), "no-store");
  const certificateBody = updatedCert.certificatePem!.replace(/-----[^-]+-----|\s/g, "");
  assert.ok(
    (await rotatedMetadata.text()).includes(certificateBody),
    "Metadata immediately exposes the rotated certificate",
  );
  assert.equal(
    (await request(`${samlPath}/revoke`, admin.token, "POST", { version: 2 })).status,
    200,
  );
  assert.equal((await fetch(`${transport}/metadata/${samlApp.slug}`)).status, 404);
  const audits = await db.auditEvent.findMany({ where: { actorId: { in: users } } });
  assert.ok(audits.some((event) => event.action === "application.sso.secret.view"));
  assert.ok(
    !JSON.stringify(audits).includes(original) && !JSON.stringify(audits).includes(newSecret),
  );

  // Members manage the apps they own, and only those.
  const other = await account("member");
  const memberApp = {
    slug: `mine-${suffix}`,
    name: "Member app",
    category: "Research",
    type: "OIDC",
    url: "https://mine.example.test",
    roles: ["member"],
  };
  const chosen = await request("/admin/apps", member.token, "POST", {
    ...memberApp,
    oidcClientId: "legacy-other",
  });
  assert.equal(chosen.status, 403, "members cannot name a client, e.g. a deployment one");
  assert.equal(
    (await request("/admin/apps", member.token, "POST", { ...memberApp, slug: "nas" })).status,
    409,
  );
  const mine = await request("/admin/apps", member.token, "POST", {
    ...memberApp,
    protocolSettings: { ...settings, redirectUris: ["https://mine.example.test/callback"] },
  });
  assert.equal(mine.status, 201);
  const mineId = ((await mine.json()) as { id: string }).id;
  apps.push(mineId);
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: mineId } })).ownerId,
    member.user.id,
  );
  const listed = (await (await request("/admin/apps", member.token)).json()) as { id: string }[];
  assert.deepEqual(
    listed.map((item) => item.id),
    [mineId],
  );
  const minePath = `/admin/apps/${mineId}/sso`;
  assert.equal((await request(minePath, member.token)).status, 200);
  assert.equal(
    (await request(`${minePath}/secret`, member.token, "POST", { version: 1 })).status,
    200,
  );
  assert.equal(
    (await request(`${minePath}/rotate`, member.token, "POST", { version: 1 })).status,
    200,
  );
  assert.equal(
    (await request(`/admin/apps/${mineId}/enable`, member.token, "POST", {})).status,
    200,
  );
  assert.equal(
    (await request(`/admin/apps/${mineId}`, member.token, "PATCH", { name: "Renamed" })).status,
    200,
  );
  assert.equal(
    (
      await request(`/admin/apps/${mineId}`, member.token, "PATCH", {
        ownerId: other.user.id,
      })
    ).status,
    403,
    "members cannot hand an app over",
  );
  for (const [target, method, body] of [
    [minePath, "GET", undefined],
    [`${minePath}/secret`, "POST", { version: 2 }],
    [`/admin/apps/${mineId}`, "PATCH", { name: "Taken" }],
    [`/admin/apps/${mineId}/enable`, "POST", {}],
    [`/admin/apps/${mineId}/disable`, "POST", {}],
    [`/admin/apps/${mineId}/icon/remove`, "POST", {}],
    [`/admin/apps/${app.id}/sso/secret`, "POST", { version: 2 }],
    [`/admin/apps/${app.id}`, "PATCH", { name: "Taken" }],
  ] as const) {
    const token = target.includes(mineId) ? other.token : member.token;
    const headers = target.endsWith("/icon/remove") ? { "if-match": randomUUID() } : {};
    const response = await api.request(`/api/v1${target}`, {
      method,
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
        "content-type": "application/json",
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.status, 404, `${method} ${target}`);
  }

  // Admins see everything with owners, can narrow to their own, and can reassign.
  const everything = (await (await request("/admin/apps", admin.token)).json()) as {
    id: string;
    owner: { kind: "person" | "role"; id: string; name: string } | null;
  }[];
  assert.deepEqual(everything.find((item) => item.id === mineId)?.owner, {
    kind: "person",
    id: member.user.id,
    name: "SSO check",
  });
  const adminOwn = (await (await request("/admin/apps?owner=me", admin.token)).json()) as {
    id: string;
  }[];
  assert.ok(adminOwn.some((item) => item.id === app.id));
  assert.ok(!adminOwn.some((item) => item.id === mineId));
  assert.equal(
    (await request(`/admin/apps/${mineId}`, admin.token, "PATCH", { ownerId: other.user.id }))
      .status,
    200,
  );
  assert.equal((await request(minePath, member.token)).status, 404);
  assert.equal((await request(minePath, other.token)).status, 200);

  process.stdout.write(
    "Application SSO: member ownership, protected reveal, encrypted storage, live client rotation, conflict/revocation, legacy isolation and signed managed SAML verified.\n",
  );
} finally {
  if (samlServer?.listening)
    await new Promise<void>((resolve) => samlServer!.close(() => resolve()));
  const records = await db.application.findMany({
    where: { id: { in: apps } },
    select: { slug: true },
  });
  await db.samlRequest.deleteMany({
    where: { spSlug: { in: records.map((record) => record.slug) } },
  });
  await db.oidcArtifact.deleteMany({ where: { id: { in: artifacts } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.applicationSso.deleteMany({ where: { applicationId: { in: apps } } });
  await db.application.deleteMany({ where: { id: { in: apps } } });
  await db.nasAccount.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
}
