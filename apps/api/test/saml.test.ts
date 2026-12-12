import assert from "node:assert/strict";
import { samlSso, ssoStorageKey } from "./saml-app.ts";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as saml from "samlify";
import { readConfig } from "../src/lib/config.ts";
import { createSamlServer } from "../src/idp/saml.ts";
import { sessionDigest } from "../src/lib/security.ts";
import type { Db } from "../src/lib/db.ts";

test("SAML IdP exposes metadata only for a pinned, signed-request SP", async () => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-saml-test-"));
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  try {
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
        "/CN=keyway-test",
      ],
      { stdio: "ignore" },
    );
    const key = readFileSync(keyPath, "utf8");
    const cert = readFileSync(certPath, "utf8");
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
      OIDC_STORAGE_KEY: ssoStorageKey,
    });
    const db = {
      application: {
        async findUnique() {
          return {
            id: "00000000-0000-4000-8000-000000000002",
            slug: "test-sp",
            enabled: true,
            type: "SAML",
            roles: [],
            sso: samlSso({
              applicationId: "00000000-0000-4000-8000-000000000002",
              metadata: sp.getMetadata(),
              key: key,
              cert: cert,
              entityId: "http://127.0.0.1:3003/metadata",
            }),
          };
        },
      },
    } as unknown as Db;
    const server = createSamlServer(config, db);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const response = await fetch(`http://127.0.0.1:${address.port}/metadata/test-sp`);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /WantAuthnRequestsSigned="true"/);
    } finally {
      server.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("signed SP request can be parsed, issued once, and then rejected as replay", async () => {
  const directory = mkdtempSync(join(tmpdir(), "keyway-saml-flow-"));
  const spKeyPath = join(directory, "sp-key.pem");
  const spCertPath = join(directory, "sp-cert.pem");
  const idpKeyPath = join(directory, "idp-key.pem");
  const idpCertPath = join(directory, "idp-cert.pem");
  try {
    for (const [keyPath, certPath, name] of [
      [spKeyPath, spCertPath, "sp"],
      [idpKeyPath, idpCertPath, "idp"],
    ] as const) {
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
          `/CN=keyway-flow-${name}`,
        ],
        { stdio: "ignore" },
      );
    }
    const spKey = readFileSync(spKeyPath, "utf8");
    const spCert = readFileSync(spCertPath, "utf8");
    const idpKey = readFileSync(idpKeyPath, "utf8");
    const idpCert = readFileSync(idpCertPath, "utf8");
    const entityID = "https://sp.example.invalid/metadata";
    const acs = "https://sp.example.invalid/acs";
    const sso = "http://127.0.0.1:3003/sso/test-sp";
    const sp = saml.ServiceProvider({
      entityID,
      privateKey: spKey,
      signingCert: spCert,
      authnRequestsSigned: true,
      wantAssertionsSigned: true,
      assertionConsumerService: [
        { Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST", Location: acs },
      ],
    });
    const idp = saml.IdentityProvider({
      entityID: "http://127.0.0.1:3003/metadata",
      privateKey: idpKey,
      signingCert: idpCert,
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
    const records = new Map<
      string,
      {
        requestId: string;
        spSlug: string;
        requestHash: string;
        requestQuery: string;
        relayState: string | null;
        expiresAt: Date;
        consumedAt: Date | null;
      }
    >();
    const userId = "00000000-0000-4000-8000-000000000001";
    const sessionToken = "test-session-token";
    const db = {
      async $queryRaw() {
        return [];
      },
      async $transaction<T>(work: (tx: Db) => Promise<T>) {
        return work(db);
      },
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
              key: idpKey,
              cert: idpCert,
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
        async create({
          data,
        }: {
          data: {
            requestId: string;
            spSlug: string;
            requestHash: string;
            requestQuery: string;
            relayState: string | null;
            expiresAt: Date;
          };
        }) {
          records.set(data.requestId, { ...data, consumedAt: null });
        },
        async updateMany({ where }: { where: { requestId: string } }) {
          const row = records.get(where.requestId);
          if (!row || row.consumedAt) return { count: 0 };
          row.consumedAt = new Date();
          return { count: 1 };
        },
      },
      session: {
        async findUnique({ where }: { where: { tokenHash: string } }) {
          return where.tokenHash === sessionDigest(sessionToken)
            ? {
                userId,
                revokedAt: null,
                expiresAt: new Date(Date.now() + 60_000),
                user: { status: "ACTIVE", roles: [{ role: { key: "member" } }] },
              }
            : null;
        },
      },
      auditEvent: {
        async create() {
          return {};
        },
      },
    } as unknown as Db;
    const server = createSamlServer(config, db);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const loginRequest = sp.createLoginRequest(idp, "redirect");
      const signedUrl = new URL(loginRequest.context);
      const target = `http://127.0.0.1:${address.port}${signedUrl.pathname}${signedUrl.search}`;
      const headers = { cookie: `keyway_session_dev=${sessionToken}` };
      for (const overrides of [
        { IssueInstant: new Date(Date.now() - 600_000).toISOString() },
        { IssueInstant: "9999999999-01-01T00:00:00Z" },
        { AssertionConsumerServiceURL: "https://unregistered.example.invalid/acs" },
        { Destination: "https://unregistered.example.invalid/sso" },
      ]) {
        const invalid = sp.createLoginRequest(idp, "redirect", (template) => {
          const id = `_${randomUUID()}`;
          return {
            id,
            context: saml.default.SamlLib.replaceTagsByValue(template, {
              ID: id,
              Destination: sso,
              Issuer: entityID,
              EntityID: entityID,
              IssueInstant: new Date().toISOString(),
              ProtocolBinding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
              AssertionConsumerServiceURL: acs,
              NameIDFormat: "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent",
              AllowCreate: true,
              ...overrides,
            }),
          };
        });
        const signed = new URL(invalid.context);
        const denied: Response = await fetch(
          `http://127.0.0.1:${address.port}/sso/test-sp${signed.search}`,
          {
            headers,
          },
        );
        assert.equal(denied.status, 400, JSON.stringify(overrides));
        assert.equal(records.size, 0);
      }
      const encodedAlias = await fetch(
        `${target}&%53AMLRequest=${encodeURIComponent(signedUrl.searchParams.get("SAMLRequest") ?? "")}`,
        { headers },
      );
      assert.equal(encodedAlias.status, 400);
      assert.equal(records.size, 0);
      const get = await fetch(target, { headers });
      assert.equal(get.status, 200);
      assert.match(await get.text(), /繼續前往 Test SP/);
      const post = await fetch(
        `http://127.0.0.1:${address.port}/sso/test-sp?requestId=${encodeURIComponent(loginRequest.id)}`,
        { method: "POST", headers: { ...headers, origin: "http://127.0.0.1:3003" } },
      );
      assert.equal(post.status, 200);
      const html = await post.text();
      const encodedResponse = /name="SAMLResponse" value="([^"]+)"/.exec(html)?.[1];
      assert.ok(encodedResponse, "IdP must return a POST-binding SAML response");
      const verified = await sp.parseLoginResponse(idp, "post", {
        body: { SAMLResponse: encodedResponse },
      });
      assert.equal(verified.extract.nameID, userId);
      const xml = Buffer.from(encodedResponse, "base64").toString("utf8");
      assert.ok(xml.includes(userId));
      const tampered = Buffer.from(
        xml.replace(userId, "00000000-0000-4000-8000-000000000009"),
      ).toString("base64");
      await assert.rejects(
        sp.parseLoginResponse(idp, "post", {
          body: { SAMLResponse: tampered },
        }),
      );
      const replay = await fetch(target, { headers });
      assert.equal(replay.status, 400);
    } finally {
      server.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
