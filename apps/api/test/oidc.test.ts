import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { createOidcProvider } from "../src/idp/oidc.ts";

test("OIDC requires persistent configuration and allowlists TLS offloading peers", async () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/portal_test",
    PUBLIC_ORIGIN: "http://127.0.0.1:3000",
    OTP_SECRET: randomBytes(32).toString("hex"),
    OIDC_ISSUER: "http://127.0.0.1:3002",
    OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
    OIDC_COOKIE_KEYS: JSON.stringify([
      randomBytes(32).toString("hex"),
      randomBytes(32).toString("hex"),
    ]),
    OIDC_JWKS_JSON: JSON.stringify({ keys: [{ ...jwk, kid: "test-signing-key" }] }),
    OIDC_CLIENTS_JSON: JSON.stringify([
      {
        client_id: "website",
        redirect_uris: ["http://127.0.0.1:3000/callback"],
        token_endpoint_auth_method: "none",
        id_token_signed_response_alg: "ES256",
        response_types: ["code"],
      },
    ]),
  });
  const db = createDb(config.DATABASE_URL);
  const provider = createOidcProvider(config, db);
  assert.throws(
    () =>
      createOidcProvider(
        {
          ...config,
          OIDC_CLIENTS_JSON: JSON.stringify([
            {
              client_id: "broken",
              redirect_uris: ["http://127.0.0.1:3000/callback"],
              token_endpoint_auth_method: "none",
              id_token_signed_response_alg: "RS256",
            },
          ]),
        },
        db,
      ),
    /no matching signing key/,
  );
  assert.equal(provider.issuer, config.OIDC_ISSUER);
  const server = createServer(provider.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(
      `http://127.0.0.1:${address.port}/.well-known/openid-configuration`,
    );
    assert.equal(response.status, 200);
    const metadata: unknown = await response.json();
    assert.ok(metadata && typeof metadata === "object" && "authorization_endpoint" in metadata);
    assert.match(String(metadata.authorization_endpoint), /\/auth$/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const [trustProxy, trustedIps, allowed] of [
    [true, ["127.0.0.1"], true],
    [true, ["192.0.2.1"], false],
    [false, ["127.0.0.1"], false],
  ] as const) {
    const proxied = createOidcProvider(
      { ...config, TRUST_PROXY: trustProxy, TRUSTED_PROXY_IPS: [...trustedIps] },
      db,
    );
    proxied.use(async (ctx) => {
      ctx.body = { ip: ctx.ip, protocol: ctx.protocol, hostname: ctx.hostname };
    });
    const proxyServer = createServer(proxied.callback());
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    try {
      const address = proxyServer.address();
      assert.ok(address && typeof address !== "string");
      const probe = async (headers: Record<string, string>) => {
        const response = await fetch(`http://127.0.0.1:${address.port}/proxy-check`, { headers });
        assert.equal(response.status, 200);
        return response.json();
      };
      const headers = {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "keyway.example.com",
        "x-forwarded-for": "203.0.113.66, 172.29.47.3",
      };
      assert.deepEqual(await probe({ ...headers, "cf-connecting-ip": "198.51.100.46" }), {
        ip: allowed ? "198.51.100.46" : "127.0.0.1",
        protocol: allowed ? "https" : "http",
        hostname: allowed ? "keyway.example.com" : "127.0.0.1",
      });
      assert.equal(
        (await probe({ ...headers, "cf-connecting-ip": "2001:db8::46" })).ip,
        allowed ? "2001:db8::46" : "127.0.0.1",
      );
      assert.equal(
        (await probe({ ...headers, "cf-connecting-ip": "not-an-ip" })).ip,
        "127.0.0.1",
        "invalid Cloudflare address cannot fall back to a forged XFF",
      );
      assert.equal(
        (await probe(headers)).ip,
        allowed ? "172.29.47.3" : "127.0.0.1",
        "local XFF uses only the trusted final hop",
      );
    } finally {
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    }
  }
  await db.$disconnect();
});
