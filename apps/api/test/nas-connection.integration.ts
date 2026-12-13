import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

/*
 * The NAS connection endpoints against PostgreSQL and a fake DSM API (self-signed HTTPS, like
 * DSM's default certificate). Connector sign-in, administrator check and group creation run for
 * real; the DSM answers from the fake.
 */
const databaseUrl = testDatabaseUrl();
assert.equal(databaseUrl.protocol, "postgresql:");
assert.equal(databaseUrl.search, "", "connection overrides are not allowed");
const storageKey = randomBytes(32).toString("base64");
const base = {
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "local-integration-only-".repeat(2),
  OIDC_STORAGE_KEY: storageKey,
  NAS_SYNC_ENABLED: "false",
};
const config = readConfig(base);
const db = createDb(databaseUrl.href);
const api = createApp({ db, config, oauthProviders: new Map() });
const prefix = `nasconn-${randomUUID().slice(0, 8)}`;
const ownedIds: string[] = [];
const ownedEmails: string[] = [];
const connectorPassword = "fake-connector-password-1234";

const directory = mkdtempSync(join(tmpdir(), "keyway-nas-connection-it-"));
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=synology",
    "-addext",
    "subjectAltName=DNS:synology,IP:127.0.0.1",
    "-keyout",
    join(directory, "key.pem"),
    "-out",
    join(directory, "cert.pem"),
  ],
  { stdio: "ignore" },
);
const key = readFileSync(join(directory, "key.pem"));
const cert = readFileSync(join(directory, "cert.pem"));
rmSync(directory, { recursive: true, force: true });
const fingerprint = createHash("sha256")
  .update(new X509Certificate(cert).raw)
  .digest("hex")
  .match(/../g)!
  .join(":")
  .toUpperCase();

/**
 * The fake DSM. Any account signs in with `connectorPassword`; only `keyway_api` is a
 * member of `administrators`. Groups persist across requests, so a created group is listed.
 */
const groups = new Set(["administrators"]);
const dsm = createServer({ key, cert }, (req, res) => {
  let body = "";
  req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
  req.on("end", () => {
    const params = new URLSearchParams(body);
    const dsmApi = params.get("api");
    const method = params.get("method");
    const reply = (payload: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(payload));
    };
    if (dsmApi === "SYNO.API.Auth" && method === "login") {
      const ok = params.get("passwd") === connectorPassword;
      return reply(
        ok
          ? { success: true, data: { sid: "fake-sid" } }
          : { success: false, error: { code: 400 } },
      );
    }
    if (dsmApi === "SYNO.API.Auth") return reply({ success: true, data: {} });
    if (dsmApi === "SYNO.Core.Group.Member" && method === "list") {
      const users = params.get("group") === "administrators" ? [{ name: "keyway_api" }] : [];
      return reply({ success: true, data: { users } });
    }
    if (dsmApi === "SYNO.Core.Group" && method === "list")
      return reply({ success: true, data: { groups: [...groups].map((name) => ({ name })) } });
    if (dsmApi === "SYNO.Core.Group" && method === "create") {
      groups.add(params.get("name") ?? "");
      return reply({ success: true, data: {} });
    }
    return reply({ success: false, error: { code: 103 } });
  });
});
dsm.listen(0, "127.0.0.1");
await once(dsm, "listening");
const dsmPort = (dsm.address() as { port: number }).port;
const dsmOrigin = `https://127.0.0.1:${dsmPort}`;

async function user(label: string, role = "member") {
  const id = randomUUID();
  const username = `${prefix}-${label}`;
  ownedIds.push(id);
  ownedEmails.push(`${username}@example.test`);
  return db.user.create({
    data: {
      id,
      username,
      email: `${username}@example.test`,
      displayName: label,
      status: "ACTIVE",
      activatedAt: new Date(),
      roles: { create: { role: { connect: { key: role } } } },
    },
  });
}
async function session(userId: string, recent = true) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
      verifiedAt: recent ? new Date() : new Date(0),
    },
  });
  return token;
}
function call(
  app: typeof api,
  method: string,
  path: string,
  token: string | undefined,
  body?: object,
) {
  return app.request(path, {
    method,
    headers: {
      origin: base.PUBLIC_ORIGIN,
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { cookie: `${sessionCookieName(base.PUBLIC_ORIGIN)}=${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function expectError(response: Response, status: number, error: string) {
  assert.equal(response.status, status, `${error}: unexpected status`);
  const payload = (await response.json()) as { error: string; help?: string };
  assert.equal(payload.error, error);
  return payload;
}

const pinned = (sha256 = fingerprint) => ({ mode: "pinned", sha256 });
const saveBody = (overrides: Record<string, unknown> = {}) => ({
  origin: dsmOrigin,
  username: "keyway_api",
  password: connectorPassword,
  trust: pinned(),
  ...overrides,
});

try {
  await db.nasConnection.deleteMany({ where: { id: 1 } });
  if (!(await db.role.findUnique({ where: { key: "admin" } })))
    await db.role.create({ data: { key: "admin", label: "admin" } });
  const admin = await user("admin", "admin");
  const member = await user("member");
  const adminToken = await session(admin.id);
  const staleAdmin = await session(admin.id, false);
  const memberToken = await session(member.id);

  // Access: admins only, and sign-in is required.
  await expectError(
    await call(api, "GET", "/api/v1/admin/nas/connection", undefined),
    401,
    "unauthorized",
  );
  await expectError(
    await call(api, "GET", "/api/v1/admin/nas/connection", memberToken),
    403,
    "forbidden",
  );
  const none = await call(api, "GET", "/api/v1/admin/nas/connection", adminToken);
  assert.equal(none.status, 200);
  assert.equal(((await none.json()) as { source: string }).source, "none");

  // Probe: the admin sees the certificate before pinning it.
  const probe = await call(
    api,
    "POST",
    "/api/v1/admin/nas/connection/probe-certificate",
    adminToken,
    { origin: dsmOrigin },
  );
  assert.equal(probe.status, 200);
  const probed = (await probe.json()) as { sha256: string; selfSigned: boolean };
  assert.equal(probed.sha256, fingerprint);
  assert.equal(probed.selfSigned, true);
  // A path is not an origin: refused by validation before any connection is made.
  const notOrigin = await call(
    api,
    "POST",
    "/api/v1/admin/nas/connection/probe-certificate",
    adminToken,
    { origin: `${dsmOrigin}/webman` },
  );
  assert.equal(notOrigin.status, 400);

  // Saving: a recent sign-in, the pinned certificate, a working connector account.
  await expectError(
    await call(api, "PUT", "/api/v1/admin/nas/connection", staleAdmin, saveBody()),
    403,
    "recent_login_required",
  );
  await expectError(
    await call(
      api,
      "PUT",
      "/api/v1/admin/nas/connection",
      adminToken,
      saveBody({ trust: pinned("00:".repeat(31) + "00") }),
    ),
    409,
    "nas_certificate_changed",
  );
  const badPassword = await call(
    api,
    "PUT",
    "/api/v1/admin/nas/connection",
    adminToken,
    saveBody({ password: "wrong-connector-pass-1" }),
  );
  const badPasswordBody = await expectError(badPassword, 400, "nas_login_failed");
  assert.match(badPasswordBody.help ?? "", /專用的 DSM 管理員帳號/);
  assert.equal(JSON.stringify(badPasswordBody).includes("wrong-connector-pass-1"), false);
  await expectError(
    await call(
      api,
      "PUT",
      "/api/v1/admin/nas/connection",
      adminToken,
      saveBody({ username: "plain" }),
    ),
    400,
    "nas_not_administrator",
  );

  const saved = await call(api, "PUT", "/api/v1/admin/nas/connection", adminToken, saveBody());
  assert.equal(saved.status, 200);
  const savedText = await saved.text();
  assert.equal(savedText.includes(connectorPassword), false, "the password is never returned");
  const view = JSON.parse(savedText) as {
    source: string;
    editable: boolean;
    passwordSaved: boolean;
    trust: { mode: string; sha256: string };
    dsmUrl: string;
    automaticSync: boolean;
  };
  assert.equal(view.source, "database");
  assert.equal(view.editable, true);
  assert.equal(view.passwordSaved, true);
  assert.equal(view.trust.mode, "pinned");
  assert.equal(view.trust.sha256, fingerprint);
  assert.equal(view.dsmUrl, `${dsmOrigin}/`);
  assert.equal(view.automaticSync, false);

  const row = await db.nasConnection.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(row.username, "keyway_api");
  assert.equal(row.passwordCiphertext.includes(connectorPassword), false, "stored encrypted");
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: admin.id, action: "nas.connection.save", outcome: "success" },
    }),
    1,
  );

  // Without an override the personal share follows the configured DSM host, without its port.
  const memberLinks = async (app: typeof api) => {
    const response = await call(app, "GET", "/api/v1/me/nas", memberToken);
    assert.equal(response.status, 200);
    return (await response.json()) as { smbPath: string | null; dsmUrl: string | null };
  };
  assert.equal((await memberLinks(api)).smbPath, "\\\\127.0.0.1\\home");

  // Test and automatic sync.
  assert.equal(
    (await call(api, "POST", "/api/v1/admin/nas/connection/test", adminToken)).status,
    200,
  );
  const synced = await call(api, "PUT", "/api/v1/admin/nas/connection/sync", adminToken, {
    enabled: true,
  });
  assert.equal(synced.status, 200);
  assert.equal(((await synced.json()) as { automaticSync: boolean }).automaticSync, true);

  // Environment settings win: the saved connection stays, but the web cannot change it.
  const envApi = createApp({
    db,
    config: readConfig({
      ...base,
      NAS_API_ORIGIN: dsmOrigin,
      NAS_DSM_URL: "https://browser.example.test/",
      NAS_SMB_HOST: "files.example.test",
      NAS_API_USERNAME: "keyway_api",
      NAS_API_PASSWORD: connectorPassword.padEnd(32, "x"),
      NAS_API_CA_PEM: cert.toString(),
    }),
    oauthProviders: new Map(),
  });
  const links = await memberLinks(envApi);
  assert.equal(links.smbPath, "\\\\files.example.test\\home");
  assert.equal(links.dsmUrl, "https://browser.example.test/");
  const envView = await call(envApi, "GET", "/api/v1/admin/nas/connection", adminToken);
  assert.equal(((await envView.json()) as { source: string }).source, "env");
  await expectError(
    await call(envApi, "PUT", "/api/v1/admin/nas/connection", adminToken, saveBody()),
    409,
    "nas_managed_by_environment",
  );
  await expectError(
    await call(envApi, "DELETE", "/api/v1/admin/nas/connection", adminToken),
    409,
    "nas_managed_by_environment",
  );

  // Disconnect needs a recent sign-in too; afterwards the connection is gone.
  await expectError(
    await call(api, "DELETE", "/api/v1/admin/nas/connection", staleAdmin),
    403,
    "recent_login_required",
  );
  assert.equal((await call(api, "DELETE", "/api/v1/admin/nas/connection", adminToken)).status, 200);
  assert.equal(
    (
      (await (await call(api, "GET", "/api/v1/admin/nas/connection", adminToken)).json()) as {
        source: string;
      }
    ).source,
    "none",
  );
  await expectError(
    await call(api, "PUT", "/api/v1/admin/nas/connection/sync", adminToken, { enabled: true }),
    409,
    "nas_not_connected",
  );
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: admin.id, action: "nas.connection.disconnect" },
    }),
    1,
  );

  // Without OIDC_STORAGE_KEY, saving names the missing variable before any DSM contact.
  const keyless = createApp({
    db,
    config: readConfig({ ...base, OIDC_STORAGE_KEY: undefined }),
    oauthProviders: new Map(),
  });
  await expectError(
    await call(keyless, "PUT", "/api/v1/admin/nas/connection", adminToken, saveBody()),
    409,
    "oidc_storage_key_missing",
  );
  process.stdout.write(
    "NAS connection: probe, pinned save, test, sync switch, env precedence, disconnect and storage-key refusal behave.\n",
  );
} finally {
  dsm.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    dsm.close((error) => (error ? reject(error) : resolve())),
  );
  try {
    const rows = await db.user.findMany({
      where: { OR: [{ id: { in: ownedIds } }, { email: { in: ownedEmails } }] },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id);
    await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await db.nasConnection.deleteMany({ where: { id: 1 } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  } finally {
    await db.$disconnect();
  }
}
