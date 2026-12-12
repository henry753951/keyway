import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { once } from "node:events";
import { nasConfigured, nasTrust, dsmRequest, NasError } from "../src/features/nas/dsm.ts";
import { nasFailureCode } from "../src/features/nas/connection-routes.ts";
import {
  normalizeFingerprint,
  parseDsmOrigin,
  probeDsmCertificate,
  refusedAddress,
  caTrustOptions,
  verifyDsmTrust,
  type NasTrust,
} from "../src/features/nas/tls.ts";
import {
  forgetNasState,
  nasState,
  passwordKey,
  withStoredConnection,
} from "../src/features/nas/settings.ts";
import { readConfig } from "../src/lib/config.ts";
import { encryptSecret } from "../src/lib/mfa.ts";
import type { Db } from "../src/lib/db.ts";

const base = {
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "https://keyway.example.com",
  OTP_SECRET: "0".repeat(32),
};
const storageKey = randomBytes(32).toString("base64");

test("the DSM origin is exactly an https origin", () => {
  assert.equal(parseDsmOrigin("https://nas.local:5001").port, "5001");
  assert.equal(parseDsmOrigin("https://192.168.1.10").hostname, "192.168.1.10");
  for (const value of [
    "http://nas.local:5001",
    "https://nas.local:5001/",
    "https://nas.local:5001/webman/login.cgi",
    "https://user:pass@nas.local:5001",
    "https://nas.local:5001?x=1",
    "nas.local:5001",
    "https://NAS.local:5001",
    "ftp://nas.local",
  ])
    assert.throws(
      () => parseDsmOrigin(value),
      (error: unknown) => error instanceof NasError && error.message === "nas_origin_invalid",
      value,
    );
});

test("fingerprints normalize to uppercase colon-separated SHA-256 and nothing else passes", () => {
  const hex = "ab".repeat(32);
  const colons = hex.match(/../g)!.join(":").toUpperCase();
  assert.equal(normalizeFingerprint(hex), colons);
  assert.equal(normalizeFingerprint(colons.toLowerCase()), colons);
  assert.equal(normalizeFingerprint("ab".repeat(31)), null);
  assert.equal(normalizeFingerprint(`${"zz".repeat(32)}`), null);
});

test("addresses that are never connected to: link-local, metadata, multicast, unspecified", () => {
  for (const address of [
    "169.254.169.254",
    "0.0.0.0",
    "224.0.0.1",
    "240.0.0.1",
    "fe80::1",
    "::",
    "ff02::1",
    "::ffff:169.254.1.1",
  ])
    assert.equal(refusedAddress(address), true, address);
  // A DSM on the LAN, or on loopback in a test, stays reachable.
  for (const address of ["10.23.45.1", "192.168.1.10", "127.0.0.1", "::1", "2001:db8::1"])
    assert.equal(refusedAddress(address), false, address);
});

test("the saved DSM password is encrypted with a key derived from OIDC_STORAGE_KEY", () => {
  const config = readConfig({ ...base, OIDC_STORAGE_KEY: storageKey });
  const key = passwordKey(config);
  assert.equal(key?.length, 32);
  const other = passwordKey(
    readConfig({ ...base, OIDC_STORAGE_KEY: randomBytes(32).toString("base64") }),
  );
  assert.notDeepEqual(key, other);
  assert.equal(passwordKey(readConfig(base)), null);
  // The key is a purpose-specific derivation, never the storage key itself.
  assert.notEqual(key?.toString("base64"), storageKey);
  assert.ok(key);
  const sealed = encryptSecret(key, "do-not-print-this-value-123");
  assert.equal(sealed.includes("do-not-print"), false);
});

test("env NAS_API_* settings win over anything saved, and no database is read for them", async () => {
  const config = readConfig({
    ...base,
    OIDC_STORAGE_KEY: storageKey,
    NAS_API_ORIGIN: "https://127.0.0.1:5001",
    NAS_API_USERNAME: "env-connector",
    NAS_API_PASSWORD: "env-password-".repeat(3),
    NAS_API_CA_PEM:
      "-----BEGIN CERTIFICATE-----\\nMIIBAAAA\\n-----END CERTIFICATE-----" + "x".repeat(60),
    NAS_SYNC_ENABLED: "true",
  });
  const db = {
    nasConnection: {
      findUnique: async () => {
        throw new Error("must not be read when env is set");
      },
    },
  } as unknown as Db;
  forgetNasState(db);
  const state = await nasState(db, config);
  assert.equal(state.source, "env");
  assert.equal(state.config.NAS_API_USERNAME, "env-connector");
  assert.equal(nasConfigured(state.config), true);
  const trust = nasTrust(state.config);
  assert.equal(trust?.mode, "ca");
  assert.ok(trust?.mode === "ca" && trust.caPem.includes("\n"));
});

function fakeDb(row: unknown, counter?: { reads: number }): Db {
  return {
    nasConnection: {
      async findUnique() {
        if (counter) counter.reads += 1;
        return row;
      },
    },
  } as unknown as Db;
}

const storedRow = (password: string, overrides: Record<string, unknown> = {}) => ({
  id: 1,
  origin: "https://nas.local:5001",
  username: "keyway_api",
  passwordCiphertext: encryptSecret(
    passwordKey(readConfig({ ...base, OIDC_STORAGE_KEY: storageKey }))!,
    password,
  ),
  trustMode: "PINNED",
  certSha256: "AB:".repeat(31) + "AB",
  certPem: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n",
  certSubject: "CN=synology",
  certIssuer: "CN=synology",
  certValidFrom: new Date("2026-01-01T00:00:00Z"),
  certValidTo: new Date("2036-01-01T00:00:00Z"),
  serverName: null,
  automaticSync: true,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date(),
  ...overrides,
});

test("a saved connection merges into the effective config, and is cached until it changes", async () => {
  const config = readConfig({ ...base, OIDC_STORAGE_KEY: storageKey });
  const counter = { reads: 0 };
  const db = fakeDb(storedRow("stored-password-for-test-1"), counter);
  forgetNasState(db);
  const state = await nasState(db, config);
  assert.equal(state.source, "database");
  assert.equal(state.problem, null);
  assert.equal(state.config.NAS_API_ORIGIN, "https://nas.local:5001");
  assert.equal(state.config.NAS_API_USERNAME, "keyway_api");
  assert.equal(state.config.NAS_API_PASSWORD, "stored-password-for-test-1");
  assert.equal(state.config.NAS_SYNC_ENABLED, true);
  assert.equal(state.config.NAS_DSM_URL, "https://nas.local:5001/");
  assert.equal(state.config.NAS_TRUST?.mode, "pinned");
  // The second read within the cache window does not touch the database again.
  await nasState(db, config);
  assert.equal(counter.reads, 1);
  forgetNasState(db);
  await nasState(db, config);
  assert.equal(counter.reads, 2);
  forgetNasState(db);
});

test("a saved connection without its storage key, or with another one, is reported and stays off", async () => {
  const withoutKey = readConfig(base);
  const db1 = fakeDb(storedRow("stored-password-for-test-1"));
  forgetNasState(db1);
  const missing = await nasState(db1, withoutKey);
  assert.equal(missing.problem, "oidc_storage_key_missing");
  assert.equal(nasConfigured(missing.config), false);
  forgetNasState(db1);

  const otherKey = readConfig({ ...base, OIDC_STORAGE_KEY: randomBytes(32).toString("base64") });
  const db2 = fakeDb(storedRow("stored-password-for-test-1"));
  forgetNasState(db2);
  const unreadable = await nasState(db2, otherKey);
  assert.equal(unreadable.problem, "nas_secret_unreadable");
  assert.equal(nasConfigured(unreadable.config), false);
  assert.equal(unreadable.config.NAS_SYNC_ENABLED, false);
  forgetNasState(db2);
});

test("with no saved connection nothing is configured, and a plain env CA stays readable", async () => {
  const config = readConfig({ ...base, OIDC_STORAGE_KEY: storageKey });
  const db = fakeDb(null);
  forgetNasState(db);
  const state = await nasState(db, config);
  assert.equal(state.source, "none");
  assert.equal(nasConfigured(state.config), false);
  forgetNasState(db);
  const merged = withStoredConnection(config, null);
  assert.equal(merged.NAS_TRUST, null);
  // A Config without the merge (tests, scripts) still reads its CA from the env settings.
  const envCa = readConfig({
    ...base,
    NAS_API_ORIGIN: "https://127.0.0.1:5001",
    NAS_API_USERNAME: "a",
    NAS_API_PASSWORD: "b".repeat(32),
    NAS_API_CA_PEM: `-----BEGIN CERTIFICATE-----\\nMIIBAAAA\\n-----END CERTIFICATE-----${"x".repeat(60)}`,
  });
  assert.equal(nasTrust(envCa)?.mode, "ca");
});

test("error codes reach responses; upstream text, SIDs and passwords never do", () => {
  assert.equal(nasFailureCode(new NasError("nas_login_failed")), "nas_login_failed");
  assert.equal(nasFailureCode(new NasError("nas_api_400")), "nas_unavailable");
  assert.equal(
    nasFailureCode(new Error("connect ECONNREFUSED sid=abc passwd=secret")),
    "nas_unavailable",
  );
});

// A DSM stand-in on loopback with a self-signed certificate, like DSM's default certificate.
let tls: { key: Buffer; cert: Buffer; directory: string };
before(() => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-nas-connection-"));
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
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      join(directory, "key.pem"),
      "-out",
      join(directory, "cert.pem"),
    ],
    { stdio: "ignore" },
  );
  tls = {
    key: readFileSync(join(directory, "key.pem")),
    cert: readFileSync(join(directory, "cert.pem")),
    directory,
  };
});
after(() => {
  rmSync(tls.directory, { recursive: true, force: true });
});

async function dsmStandIn(): Promise<{ server: Server; origin: URL; fingerprint: string }> {
  const server = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ success: true, data: { sid: "fake" } }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const fingerprint = createHash("sha256")
    .update(new X509Certificate(tls.cert).raw)
    .digest("hex")
    .match(/../g)!
    .join(":")
    .toUpperCase();
  return { server, origin: new URL(`https://127.0.0.1:${address.port}`), fingerprint };
}

test("probing reports the certificate; a pinned connection trusts only that certificate", async (t) => {
  const { server, origin, fingerprint } = await dsmStandIn();
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const probed = await probeDsmCertificate(origin);
  assert.equal(probed.sha256, fingerprint);
  assert.equal(probed.selfSigned, true);
  assert.match(probed.pem, /BEGIN CERTIFICATE/);

  const pinned: NasTrust = { mode: "pinned", sha256: fingerprint, certPem: probed.pem };
  await verifyDsmTrust(origin, pinned);
  const config = readConfig({ ...base, OIDC_STORAGE_KEY: storageKey });
  const merged = {
    ...config,
    NAS_API_ORIGIN: origin.origin,
    NAS_API_USERNAME: "u",
    NAS_API_PASSWORD: "p".repeat(16),
    NAS_TRUST: pinned,
  };
  const answer = await dsmRequest(merged, "SYNO.API.Auth", "login", { account: "u" });
  assert.deepEqual(answer, { sid: "fake" });

  // The same server with a different pin is refused, with the code that says why.
  const wrong: NasTrust = { mode: "pinned", sha256: "00:".repeat(31) + "00", certPem: probed.pem };
  await assert.rejects(
    verifyDsmTrust(origin, wrong),
    (error: unknown) => error instanceof NasError && error.message === "nas_certificate_changed",
  );
  await assert.rejects(
    dsmRequest({ ...merged, NAS_TRUST: wrong }, "SYNO.API.Auth", "login", {}),
    (error: unknown) => error instanceof NasError && error.message === "nas_certificate_changed",
  );
});

test("CA trust accepts a certificate its CA issued, checked against the configured name", async (t) => {
  const { server, origin } = await dsmStandIn();
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const caPem = tls.cert.toString();
  await verifyDsmTrust(origin, { mode: "ca", caPem, serverName: "localhost" });
  await assert.rejects(
    verifyDsmTrust(origin, { mode: "ca", caPem, serverName: "not-the-name.example" }),
    (error: unknown) => error instanceof NasError && error.message === "nas_certificate_untrusted",
  );
  // Options built for a CA never disable verification.
  const options = caTrustOptions(
    { mode: "ca", caPem, serverName: "localhost" },
    { servername: undefined },
  );
  assert.equal(options.ca, caPem);
  assert.equal(options.servername, "localhost");
});

test("a pinned certificate issued by a CA is trusted by its fingerprint alone, and a wrong pin is refused before any HTTP", async (t) => {
  // The DSM default: a leaf signed by a generated CA, with no CA flag on the leaf.
  const directory = mkdtempSync(join(tmpdir(), "keyway-nas-chain-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = (args: string[]) =>
    execFileSync("openssl", args, { cwd: directory, stdio: "ignore" });
  run([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=Synology Inc. CA",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
  ]);
  run([
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-subj",
    "/CN=synology",
    "-keyout",
    "leaf.key",
    "-out",
    "leaf.csr",
  ]);
  writeFileSync(
    join(directory, "leaf.ext"),
    "subjectAltName=DNS:synology,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n",
  );
  run([
    "x509",
    "-req",
    "-in",
    "leaf.csr",
    "-CA",
    "ca.pem",
    "-CAkey",
    "ca.key",
    "-CAcreateserial",
    "-days",
    "1",
    "-extfile",
    "leaf.ext",
    "-out",
    "leaf.pem",
  ]);
  const leafKey = readFileSync(join(directory, "leaf.key"));
  const leafPem = readFileSync(join(directory, "leaf.pem"));
  const caPem = readFileSync(join(directory, "ca.pem"));
  let requests = 0;
  const server = createServer({ key: leafKey, cert: leafPem }, (req, res) => {
    requests += 1;
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ success: true, data: { sid: "chain" } }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const origin = new URL(`https://127.0.0.1:${(server.address() as { port: number }).port}`);
  const sha256 = new X509Certificate(leafPem).fingerprint256;

  const probed = await probeDsmCertificate(origin);
  assert.equal(probed.sha256, sha256);
  assert.equal(probed.selfSigned, false, "not self-signed, so it cannot vouch for itself");
  await verifyDsmTrust(origin, { mode: "pinned", sha256, certPem: probed.pem });
  // The CA route still validates the chain and the name.
  await verifyDsmTrust(origin, { mode: "ca", caPem: caPem.toString(), serverName: "synology" });

  const config = readConfig({ ...base, OIDC_STORAGE_KEY: storageKey });
  const merged = {
    ...config,
    NAS_API_ORIGIN: origin.origin,
    NAS_API_USERNAME: "u",
    NAS_API_PASSWORD: "p".repeat(16),
    NAS_TRUST: { mode: "pinned" as const, sha256, certPem: probed.pem },
  };
  assert.deepEqual(await dsmRequest(merged, "SYNO.API.Auth", "login", { account: "u" }), {
    sid: "chain",
  });

  const before = requests;
  const wrong = { mode: "pinned" as const, sha256: "00:".repeat(31) + "00", certPem: probed.pem };
  await assert.rejects(
    dsmRequest({ ...merged, NAS_TRUST: wrong }, "SYNO.API.Auth", "login", {}),
    (error: unknown) => error instanceof NasError && error.message === "nas_certificate_changed",
  );
  assert.equal(requests, before, "no HTTP request reaches a server with a different certificate");
});

test("an unreachable DSM fails with a stable code and no connection details", async () => {
  const closed = await (async () => {
    const server = createServer({ key: tls.key, cert: tls.cert });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = (server.address() as { port: number }).port;
    await new Promise<void>((done) => server.close(() => done()));
    return new URL(`https://127.0.0.1:${port}`);
  })();
  await assert.rejects(
    probeDsmCertificate(closed),
    (error: unknown) => error instanceof NasError && error.message === "nas_unavailable",
  );
});
