import assert from "node:assert/strict";
import { samlSso, ssoStorageKey } from "./saml-app.ts";
import childProcess, { execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import * as saml from "samlify";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionDigest } from "../src/lib/security.ts";
import { createSamlServer } from "../src/idp/saml.ts";
import {
  acceptableSamlXml,
  SamlValidatorBusy,
  validateSamlXml,
  validatorLoad,
  withValidatorBusySignal,
} from "../src/idp/saml-validator.ts";
import { prepareSettings } from "../src/features/application-sso/settings.ts";
import type { Application } from "../src/generated/prisma/client.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

const realSpawn = childProcess.spawn;
type SpawnCall = { command: string; options: { env?: NodeJS.ProcessEnv } };
const spawned: SpawnCall[] = [];

/** Records every spawn (and its options), optionally replacing the process with a fake. */
function useSpawn(fake?: () => ChildProcess) {
  spawned.length = 0;
  childProcess.spawn = ((command: string, args: string[], options: SpawnCall["options"]) => {
    spawned.push({ command, options });
    return fake ? fake() : realSpawn(command, args, options as childProcess.SpawnOptions);
  }) as typeof childProcess.spawn;
  syncBuiltinESMExports();
}
function restoreSpawn() {
  childProcess.spawn = realSpawn;
  syncBuiltinESMExports();
}

/** A stand-in xmllint that exits only when told to (or when killed). */
class HangingChild extends EventEmitter {
  stdin = Object.assign(new EventEmitter(), { end: () => {} });
  kill() {
    queueMicrotask(() => this.emit("close", null));
    return true;
  }
  exit(code: number) {
    this.emit("close", code);
  }
}

function keyPair(directory: string, name: string) {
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
      `/CN=keyway-${name}`,
    ],
    { stdio: "ignore" },
  );
  return { key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") };
}

const plainRequest = `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_0123456789abcdef" Version="2.0" IssueInstant="2026-11-28T00:00:00Z" Destination="http://127.0.0.1:3003/sso/test-sp" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" AssertionConsumerServiceURL="https://sp.example.invalid/acs"><saml:Issuer>https://sp.example.invalid/metadata</saml:Issuer><samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent" AllowCreate="true"/></samlp:AuthnRequest>`;
const doctype = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "b">]>${plainRequest}`;
const utf8 = (text: string) => Buffer.from(text, "utf8");
const utf16be = (text: string) => Buffer.from(text, "utf16le").swap16();

test("SAML XML byte gate admits plain UTF-8 requests only", () => {
  for (const ok of [
    plainRequest,
    `<?xml version="1.0" encoding="UTF-8"?>${plainRequest}`,
    `<?xml version='1.0' encoding='utf-8'?>\n${plainRequest}`,
    `<!-- an SP comment -->${plainRequest}`,
    plainRequest.replace("</saml:Issuer>", "</saml:Issuer><![CDATA[x]]>"),
    plainRequest.replace("persistent", "persistenté中"),
  ])
    assert.equal(acceptableSamlXml(utf8(ok)), true, ok.slice(0, 60));
  const rejected: Array<[string, Buffer]> = [
    ["UTF-16LE", Buffer.from(`<?xml version="1.0" encoding="UTF-16"?>${plainRequest}`, "utf16le")],
    ["UTF-16BE", utf16be(`<?xml version="1.0" encoding="UTF-16"?>${plainRequest}`)],
    ["UTF-16LE DOCTYPE", Buffer.from(doctype, "utf16le")],
    ["UTF-8 BOM", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(plainRequest)])],
    [
      "UTF-16 BOM",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plainRequest, "utf16le")]),
    ],
    ["NUL", utf8(plainRequest.replace("Version", "\0Version"))],
    ["invalid UTF-8", Buffer.concat([utf8(plainRequest), Buffer.from([0xc3, 0x28])])],
    ["replacement character", utf8(plainRequest.replace("persistent", "�"))],
    ["DOCTYPE", utf8(doctype)],
    ["doctype", utf8(`<!doctype r>${plainRequest}`)],
    ["ENTITY", utf8(`<!ENTITY a "b">${plainRequest}`)],
    ["ELEMENT", utf8(`<!ELEMENT r ANY>${plainRequest}`)],
    ["DOCTYPE in a comment", utf8(`<!-- <!DOCTYPE r> -->${plainRequest}`)],
    ["UTF-7 declaration", utf8(`<?xml version="1.0" encoding="UTF-7"?>+ADw-!DOCTYPE r+AD4-`)],
    ["UTF-16 declaration", utf8(`<?xml version="1.0" encoding="UTF-16"?>${plainRequest}`)],
    ["unterminated declaration", utf8(`<?xml version="1.0" ${plainRequest}`)],
    ["empty", Buffer.alloc(0)],
    ["oversized", utf8(`${plainRequest}${" ".repeat(65_536)}`)],
  ];
  for (const [name, bytes] of rejected) assert.equal(acceptableSamlXml(bytes), false, name);
});

test("rejected SAML XML never starts xmllint, which runs without the service's secrets", async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://keyway:secret@db.invalid/keyway";
  useSpawn();
  try {
    for (const xml of [
      // How samlify hands the validator a UTF-16 request: decoded as UTF-8, NULs included.
      Buffer.from(doctype, "utf16le").toString("utf8"),
      utf16be(doctype).toString("utf8"),
      `﻿${plainRequest}`,
      plainRequest.replace("Version", "\0Version"),
      doctype,
      `<!DocType r>${plainRequest}`,
      `${plainRequest}\uD800`,
    ])
      await assert.rejects(validateSamlXml(xml), /Invalid SAML XML/);
    assert.equal(spawned.length, 0);
    assert.equal(await validateSamlXml(plainRequest), "VALID");
    assert.equal(await validateSamlXml(`<!-- c -->${plainRequest}`), "VALID");
    assert.equal(spawned.length, 2);
    for (const call of spawned) {
      assert.equal(call.command, "xmllint");
      assert.ok(call.options.env, "xmllint gets an explicit environment");
      assert.deepEqual(Object.keys(call.options.env).sort(), ["LANG", "PATH"]);
      assert.equal(call.options.env.DATABASE_URL, undefined);
    }
  } finally {
    restoreSpawn();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test("xmllint runs four at a time, queues 32 and turns the rest away as busy", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const children: HangingChild[] = [];
  useSpawn(() => {
    const child = new HangingChild();
    children.push(child);
    return child as unknown as ChildProcess;
  });
  try {
    const pending = Array.from({ length: 36 }, () => validateSamlXml(plainRequest));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(validatorLoad(), { running: 4, waiting: 32 });
    assert.equal(spawned.length, 4);
    await assert.rejects(validateSamlXml(plainRequest), SamlValidatorBusy);
    // samlify swallows validator errors; the busy signal still reaches the caller.
    await assert.rejects(
      withValidatorBusySignal(async () => {
        try {
          return await validateSamlXml(plainRequest);
        } catch {
          throw new Error("ERR_INVALID_XML");
        }
      }),
      SamlValidatorBusy,
    );
    // A hung xmllint is killed at the 3 s limit and its slot goes to the next request.
    t.mock.timers.tick(3_000);
    await Promise.allSettled(pending.slice(0, 4));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(spawned.length, 8);
    assert.deepEqual(validatorLoad(), { running: 4, waiting: 28 });
    while (children.some((child) => child.listenerCount("close") > 0)) {
      for (const child of children) if (child.listenerCount("close") > 0) child.exit(0);
      await new Promise((resolve) => setImmediate(resolve));
    }
    const results = await Promise.allSettled(pending);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 32);
    assert.deepEqual(validatorLoad(), { running: 0, waiting: 0 });
    assert.equal(spawned.length, 36);
  } finally {
    restoreSpawn();
  }
});

test("certificate generation runs openssl without the service's secrets", async () => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-saml-env-"));
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://keyway:secret@db.invalid/keyway";
  try {
    const { key, cert } = keyPair(directory, "sp");
    const sp = saml.ServiceProvider({
      entityID: "https://sp.example.invalid/metadata",
      privateKey: key,
      signingCert: cert,
      authnRequestsSigned: true,
      wantAssertionsSigned: true,
      assertionConsumerService: [
        {
          Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
          Location: "https://sp.example.invalid/acs",
        },
      ],
    });
    const config = readConfig({
      DATABASE_URL: "postgresql://localhost:5432/portal_test",
      PUBLIC_ORIGIN: "http://127.0.0.1:3000",
      OTP_SECRET: "01234567890123456789012345678901",
      SAML_ISSUER: "http://127.0.0.1:3003",
      OIDC_STORAGE_KEY: Buffer.alloc(32, 7).toString("base64"),
    });
    useSpawn();
    const prepared = await prepareSettings(
      config,
      { id: "00000000-0000-4000-8000-000000000003", slug: "env-sp", type: "SAML" } as Application,
      { type: "SAML", spMetadata: sp.getMetadata(), encrypted: false, nameId: "subject" },
      null,
    );
    assert.match(prepared.signingCertPem ?? "", /BEGIN CERTIFICATE/);
    assert.equal(spawned.length, 1);
    assert.deepEqual(Object.keys(spawned[0]?.options.env ?? {}).sort(), ["LANG", "PATH"]);
  } finally {
    restoreSpawn();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("SSO endpoint refuses DTD and non-UTF-8 requests before xmllint, and still signs in", async () => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-saml-hardening-"));
  try {
    const spKeys = keyPair(directory, "sp");
    const idpKeys = keyPair(directory, "idp");
    const entityID = "https://sp.example.invalid/metadata";
    const sso = "http://127.0.0.1:3003/sso/test-sp";
    const sp = saml.ServiceProvider({
      entityID,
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
      entityID: "http://127.0.0.1:3003/metadata",
      privateKey: idpKeys.key,
      signingCert: idpKeys.cert,
      wantAuthnRequestsSigned: true,
      singleSignOnService: [
        { Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect", Location: sso },
      ],
    });
    const config = readConfig({
      DATABASE_URL: "postgresql://localhost:5432/portal_test",
      PUBLIC_ORIGIN: "http://127.0.0.1:3000",
      OTP_SECRET: "01234567890123456789012345678901",
      SAML_ISSUER: "http://127.0.0.1:3003",
      OIDC_STORAGE_KEY: ssoStorageKey,
    });
    const sessionToken = "hardening-session";
    const records = new Map<string, object>();
    const db = {
      $queryRaw: fakeRateLimitBuckets(),
      application: {
        async findUnique() {
          return {
            id: "00000000-0000-4000-8000-000000000002",
            name: "Test SP",
            slug: "test-sp",
            enabled: true,
            type: "SAML",
            sso: samlSso({
              applicationId: "00000000-0000-4000-8000-000000000002",
              metadata: sp.getMetadata(),
              key: idpKeys.key,
              cert: idpKeys.cert,
              entityId: "http://127.0.0.1:3003/metadata",
            }),
            roles: [{ role: { key: "member" } }],
          };
        },
      },
      samlRequest: {
        async findUnique({ where }: { where: { requestId: string } }) {
          return records.get(where.requestId) ?? null;
        },
        async create({ data }: { data: { requestId: string } }) {
          records.set(data.requestId, { ...data, consumedAt: null });
        },
      },
      session: {
        async findUnique({ where }: { where: { tokenHash: string } }) {
          return where.tokenHash === sessionDigest(sessionToken)
            ? {
                userId: "00000000-0000-4000-8000-000000000001",
                revokedAt: null,
                recoveryOnly: false,
                expiresAt: new Date(Date.now() + 60_000),
                user: {
                  status: "ACTIVE",
                  mfaRecoveryRequired: false,
                  roles: [{ role: { key: "member" } }],
                },
              }
            : null;
        },
      },
    } as unknown as Db;
    const server = createSamlServer(config, db);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    useSpawn();
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = `http://127.0.0.1:${address.port}/sso/test-sp`;
      const headers = { cookie: `keyway_session_dev=${sessionToken}` };
      const payload = (bytes: Buffer) => deflateRawSync(bytes).toString("base64");
      for (const [name, value] of [
        ["UTF-16LE", encodeURIComponent(payload(Buffer.from(doctype, "utf16le")))],
        ["UTF-16BE", encodeURIComponent(payload(utf16be(doctype)))],
        ["BOM", encodeURIComponent(payload(Buffer.from(`﻿${plainRequest}`)))],
        ["NUL", encodeURIComponent(payload(utf8(plainRequest.replace("Version", "\0Version"))))],
        ["DOCTYPE", encodeURIComponent(payload(utf8(doctype)))],
        // Encoded twice: samlify decodes the value once more, and so must the gate.
        [
          "double-encoded UTF-16LE",
          encodeURIComponent(encodeURIComponent(payload(Buffer.from(doctype, "utf16le")))),
        ],
      ]) {
        const response = await fetch(`${base}?SAMLRequest=${value}&SigAlg=x&Signature=x`, {
          headers,
        });
        assert.equal(response.status, 400, name);
      }
      assert.equal(spawned.length, 0, "no rejected request reaches xmllint");

      const login = sp.createLoginRequest(idp, "redirect");
      const signed = new URL(login.context);
      const xml = inflateRawSync(
        Buffer.from(signed.searchParams.get("SAMLRequest") ?? "", "base64"),
      );
      assert.equal(acceptableSamlXml(xml), true, "samlify's own requests pass the gate");
      const accepted = await fetch(`${base}${signed.search}`, { headers });
      assert.equal(accepted.status, 200);
      assert.match(await accepted.text(), /繼續前往 Test SP/);
      assert.equal(spawned.length, 1);
      assert.equal(spawned[0]?.options.env?.DATABASE_URL, undefined);
    } finally {
      restoreSpawn();
      server.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("SSO endpoint limits each visitor address and answers 503 while validators are full", async () => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-saml-limits-"));
  const children: HangingChild[] = [];
  try {
    const spKeys = keyPair(directory, "sp");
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
    const idpKeys = keyPair(directory, "idp");
    const configFor = (trusted: string) =>
      readConfig({
        DATABASE_URL: "postgresql://localhost:5432/portal_test",
        PUBLIC_ORIGIN: "http://127.0.0.1:3000",
        OTP_SECRET: "01234567890123456789012345678901",
        SAML_ISSUER: "http://127.0.0.1:3003",
        OIDC_STORAGE_KEY: ssoStorageKey,
        TRUST_PROXY: "true",
        TRUSTED_PROXY_IPS: trusted,
      });
    const db = {
      $queryRaw: fakeRateLimitBuckets(),
      application: {
        async findUnique() {
          return {
            id: "00000000-0000-4000-8000-000000000002",
            name: "Test SP",
            slug: "test-sp",
            enabled: true,
            type: "SAML",
            sso: samlSso({
              applicationId: "00000000-0000-4000-8000-000000000002",
              metadata: sp.getMetadata(),
              key: idpKeys.key,
              cert: idpKeys.cert,
              entityId: "http://127.0.0.1:3003/metadata",
            }),
            roles: [],
          };
        },
      },
    } as unknown as Db;
    const listen = async (server: ReturnType<typeof createSamlServer>) => {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      return `http://127.0.0.1:${address.port}/sso/test-sp`;
    };

    // Behind the trusted proxy (this test's own socket), each visitor counts on its own.
    const limited = createSamlServer(configFor("127.0.0.1"), db);
    try {
      const url = await listen(limited);
      const from = (ip: string) => fetch(url, { headers: { "cf-connecting-ip": ip } });
      for (let index = 0; index < 120; index++)
        assert.equal((await from("203.0.113.7")).status, 400);
      const refused = await from("203.0.113.7");
      assert.equal(refused.status, 429);
      assert.equal(refused.headers.get("retry-after"), "60");
      assert.equal((await from("203.0.113.8")).status, 400);
    } finally {
      limited.close();
    }

    // Unsigned look-alikes reach xmllint (samlify validates before the signature), so the
    // validator pool is what bounds them: 4 running + 32 waiting, then 503.
    useSpawn(() => {
      const child = new HangingChild();
      children.push(child);
      return child as unknown as ChildProcess;
    });
    const busy = createSamlServer(configFor("192.0.2.1"), db);
    try {
      const url = await listen(busy);
      const query = `?SAMLRequest=${encodeURIComponent(
        deflateRawSync(utf8(plainRequest)).toString("base64"),
      )}&SigAlg=x&Signature=x`;
      const hung = Array.from({ length: 36 }, () => fetch(`${url}${query}`));
      while (validatorLoad().waiting < 32) await new Promise((resolve) => setTimeout(resolve, 5));
      const response = await fetch(`${url}${query}`);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("retry-after"), "5");
      assert.equal(spawned.length, 4);
      while (validatorLoad().running > 0) {
        for (const child of children) if (child.listenerCount("close") > 0) child.exit(1);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      for (const result of await Promise.all(hung)) assert.equal(result.status, 400);
    } finally {
      busy.close();
    }
  } finally {
    restoreSpawn();
    rmSync(directory, { recursive: true, force: true });
  }
});
