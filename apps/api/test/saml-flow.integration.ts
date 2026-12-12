import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as saml from "samlify";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { createSamlServer } from "../src/idp/saml.ts";
import { samlSso, ssoStorageKey } from "./saml-app.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const url = testDatabaseUrl();
const db = createDb(url.href);
assert.equal(await db.user.count(), 0, "SAML integration requires an empty isolated user database");
const directory = mkdtempSync(join(tmpdir(), "keyway-saml-transaction-"));
const userId = randomUUID();
const appId = randomUUID();
const roleId = randomUUID();
const slug = `saml-flow-${randomUUID().slice(0, 8)}`;
const requestIds: string[] = [];
let server: ReturnType<typeof createSamlServer> | undefined;

try {
  const credentials: { key: string; cert: string }[] = [];
  for (const name of ["sp", "idp"]) {
    const keyPath = join(directory, `${name}-key.pem`);
    const certPath = join(directory, `${name}-cert.pem`);
    execFileSync(
      "openssl",
      [
        "req",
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
        `/CN=keyway-saml-flow-${name}`,
      ],
      { stdio: "ignore" },
    );
    credentials.push({ key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") });
  }
  const [spKeys, idpKeys] = credentials;
  assert.ok(spKeys && idpKeys);
  const issuer = "http://127.0.0.1:3003";
  const sp = saml.ServiceProvider({
    entityID: "https://sp.example.invalid/metadata",
    privateKey: spKeys.key,
    signingCert: spKeys.cert,
    authnRequestsSigned: true,
    wantAssertionsSigned: true,
    assertionConsumerService: [
      {
        Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
        Location: "https://sp.example.invalid/acs",
      },
    ],
  });
  const idp = saml.IdentityProvider({
    entityID: `${issuer}/metadata`,
    signingCert: idpKeys.cert,
    wantAuthnRequestsSigned: true,
    singleSignOnService: [
      {
        Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
        Location: `${issuer}/sso/${slug}`,
      },
    ],
  });
  const config = readConfig({
    DATABASE_URL: url.href,
    PUBLIC_ORIGIN: "http://127.0.0.1:5174",
    OTP_SECRET: "saml-flow-test-secret-at-least-32-characters",
    SAML_ISSUER: issuer,
    OIDC_STORAGE_KEY: ssoStorageKey,
  });
  await db.role.create({ data: { id: roleId, key: slug, label: "SAML flow test" } });
  await db.user.create({
    data: {
      id: userId,
      username: slug,
      email: `${slug}@example.test`,
      displayName: "SAML flow test",
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { roleId } },
    },
  });
  const { applicationId: _appId, ...samlRow } = samlSso({
    applicationId: appId,
    metadata: sp.getMetadata(),
    key: idpKeys.key,
    cert: idpKeys.cert,
    entityId: `${issuer}/metadata`,
  });
  await db.application.create({
    data: {
      id: appId,
      slug,
      name: "SAML flow test",
      category: "Test",
      type: "SAML",
      url: "https://sp.example.invalid/",
      enabled: true,
      roles: { create: { roleId } },
      sso: {
        create: samlRow,
      },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const headers = { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
  server = createSamlServer(config, db);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const start = async () => {
    const request = sp.createLoginRequest(idp, "redirect");
    requestIds.push(request.id);
    const signed = new URL(request.context);
    const response = await fetch(`${origin}${signed.pathname}${signed.search}`, { headers });
    assert.equal(response.status, 200);
    return request.id;
  };
  const complete = (requestId: string) =>
    fetch(`${origin}/sso/${slug}?requestId=${encodeURIComponent(requestId)}`, {
      method: "POST",
      headers: { ...headers, origin: issuer },
    });
  const requestId = await start();
  await db.$executeRaw`ALTER TABLE "AuditEvent" ADD CONSTRAINT saml_flow_test_failure CHECK ("action" <> 'auth.saml') NOT VALID`;
  try {
    const failed = await complete(requestId);
    assert.equal(failed.status, 400);
    assert.doesNotMatch(await failed.text(), /name="SAMLResponse"/);
    assert.equal(
      (await db.samlRequest.findUniqueOrThrow({ where: { requestId } })).consumedAt,
      null,
    );
    assert.equal(await db.auditEvent.count({ where: { actorId: userId } }), 0);
  } finally {
    await db.$executeRaw`ALTER TABLE "AuditEvent" DROP CONSTRAINT IF EXISTS saml_flow_test_failure`;
  }
  const retried = await complete(requestId);
  assert.equal(retried.status, 200);
  const encoded = /name="SAMLResponse" value="([^"]+)"/.exec(await retried.text())?.[1];
  assert.ok(encoded);
  const parsed = await sp.parseLoginResponse(idp, "post", { body: { SAMLResponse: encoded } });
  assert.equal(parsed.extract.nameID, userId);
  assert.equal((await complete(requestId)).status, 400);
  const concurrentId = await start();
  const concurrent = await Promise.all([complete(concurrentId), complete(concurrentId)]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 400]);
  assert.equal(await db.auditEvent.count({ where: { actorId: userId, action: "auth.saml" } }), 2);
  process.stdout.write(
    "SAML PostgreSQL rollback, retry, signed response, replay and concurrent issuance verified.\n",
  );
} finally {
  if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
  await db.samlRequest.deleteMany({ where: { requestId: { in: requestIds } } });
  await db.auditEvent.deleteMany({ where: { actorId: userId } });
  await db.applicationSso.deleteMany({ where: { applicationId: appId } });
  await db.application.deleteMany({ where: { id: appId } });
  await db.user.deleteMany({ where: { id: userId } });
  await db.role.deleteMany({ where: { id: roleId } });
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
}
