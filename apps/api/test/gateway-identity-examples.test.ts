import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  generateIdentityKey,
  IdentitySigner,
  sealIdentityKey,
  unsealIdentityKey,
  type IdentityJwk,
  type IdentitySubject,
} from "../src/features/app-routes/gateway-identity.ts";
import { createWhoami } from "../../../examples/whoami/server.ts";
import { KeySet, verifyIdentity } from "../../../examples/whoami/verify.ts";

/**
 * The verification code we publish actually works: each snippet (Node, and Python/Go when the
 * toolchain is present) runs as a small server and checks assertions signed the way the agent
 * signs them, against a locally served key set. The whoami demo is checked the same way.
 */

const root = fileURLToPath(new URL("../../../", import.meta.url));
const issuer = "https://auth.example.test";
const audience = "example.apps.example.test";
const token = "test-only-agent-token".padEnd(40, "x");

function signerFor(key = generateIdentityKey()) {
  const sealed = sealIdentityKey(key.privateDer, key.publicJwk.kid, token);
  const opened = unsealIdentityKey(sealed, key.publicJwk.kid, token)!;
  return { jwk: key.publicJwk, signer: new IdentitySigner(opened, key.publicJwk.kid, issuer) };
}
const member: IdentitySubject = {
  kind: "session",
  user: {
    id: "7d0b6c1e-4d1f-4b55-9a51-0c1e9b0f2a11",
    username: "member",
    email: "member@example.test",
    roles: ["member"],
    name: "<b>許</b> 同學",
  },
};
const service: IdentitySubject = {
  kind: "token",
  tokenId: "2f9d1c7a-9e0e-4f3a-8f62-6d1d2b8b1c33",
  owner: undefined,
};

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A local key set server whose keys a test can change (rotation). */
async function keyServer(keys: IdentityJwk[]) {
  let fetches = 0;
  const server = createServer((_request, response) => {
    fetches++;
    response.writeHead(200, { "content-type": "application/jwk-set+json" });
    response.end(JSON.stringify({ keys }));
  });
  const url = `${await listen(server)}/.well-known/keyway-gateway-keys.json`;
  return { url, keys, server, fetches: () => fetches };
}

const freePort = async () => {
  const server = createServer();
  const origin = await listen(server);
  server.close();
  return Number(new URL(origin).port);
};

async function startSnippet(command: string, args: string[], env: Record<string, string>) {
  const port = await freePort();
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr!.on("data", (chunk) => (stderr += String(chunk)));
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await fetch(origin);
      return { origin, child };
    } catch {
      if (child.exitCode !== null || Date.now() > deadline)
        throw new Error(`${command} did not start: ${stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
}

async function exercise(
  name: string,
  start: (env: Record<string, string>) => Promise<{ origin: string; child: ChildProcess }>,
) {
  const { jwk, signer } = signerFor();
  const keys = await keyServer([jwk]);
  const env = { KEYWAY_ISSUER: issuer, KEYWAY_JWKS_URL: keys.url, APP_HOST: audience };
  const { origin, child } = await start(env);
  try {
    const call = async (identity?: string) => {
      const response = await fetch(origin, {
        headers: identity ? { "x-keyway-identity": identity } : {},
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const now = Date.now();
    const signed = await call(signer.assertion("s:1", audience, member, now));
    assert.equal(signed.status, 200, `${name}: ${JSON.stringify(signed.body)}`);
    assert.equal(signed.body.user, member.kind === "session" ? member.user.id : null);
    assert.equal(signed.body.username, "member");
    assert.deepEqual(signed.body.roles, ["member"]);
    const machine = await call(signer.assertion("t:1", audience, service, now));
    assert.equal(machine.status, 200, name);
    assert.equal(machine.body.user, null);
    assert.equal(machine.body.token, "service");
    assert.equal((await call()).status, 401, `${name}: missing`);
    assert.equal(
      (await call(signer.assertion("s:2", "other.apps.example.test", member, now))).status,
      401,
      `${name}: another app's assertion`,
    );
    assert.equal(
      (await call(signer.assertion("s:3", audience, member, now - 120_000))).status,
      401,
      `${name}: expired`,
    );
    const forged = signerFor().signer.assertion("s:4", audience, member, now);
    const [, payload, signature] = forged.split(".");
    const relabelled = `${signer.assertion("s:5", audience, member, now).split(".")[0]}.${payload}.${signature}`;
    assert.equal((await call(relabelled)).status, 401, `${name}: foreign signature`);
  } finally {
    child.kill();
    keys.server.closeAllConnections();
    keys.server.close();
  }
}

test("the Node.js snippet verifies, binds the audience and rejects bad assertions", async () => {
  await exercise("node", (env) =>
    startSnippet(process.execPath, ["examples/gateway-identity/verify-node.mjs"], env),
  );
});

const python = spawnSync("python3", ["-c", "import jwt, cryptography"], { encoding: "utf8" });
test(
  "the Python snippet verifies the same way",
  { skip: python.status === 0 ? false : "python3 with pyjwt[crypto] is not installed" },
  async () => {
    await exercise("python", (env) =>
      startSnippet("python3", ["examples/gateway-identity/verify.py"], env),
    );
  },
);

const go = spawnSync("go", ["version"], { encoding: "utf8" });
test(
  "the Go snippet verifies the same way",
  { skip: go.status === 0 ? false : "go is not installed", timeout: 180_000 },
  async () => {
    // Built first, so the test stops the server itself rather than `go run`.
    const dir = mkdtempSync(join(tmpdir(), "keyway-verify-go-"));
    try {
      const binary = join(dir, "verify");
      const build = spawnSync(
        "go",
        ["build", "-o", binary, "examples/gateway-identity/verify.go"],
        {
          cwd: root,
          encoding: "utf8",
        },
      );
      assert.equal(build.status, 0, build.stderr);
      await exercise("go", (env) => startSnippet(binary, [], env));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("the docs page and Markdown carry the tested snippets verbatim", () => {
  const markdown = readFileSync(`${root}docs/GATEWAY-IDENTITY.md`, "utf8");
  for (const file of ["verify-node.mjs", "verify.py", "verify.go"])
    assert.ok(
      markdown.includes(readFileSync(`${root}examples/gateway-identity/${file}`, "utf8").trim()),
      `${file} is in docs/GATEWAY-IDENTITY.md`,
    );
});

test("whoami verifies with reasons, refetches the key set on rotation and escapes the page", async () => {
  const first = signerFor();
  const keys = await keyServer([first.jwk]);
  const set = new KeySet(keys.url);
  const expected = { issuer, audience };
  const now = Date.now();
  const ok = await verifyIdentity(
    first.signer.assertion("s:1", audience, member, now),
    set,
    expected,
    now,
  );
  assert.equal(ok.ok, true);
  const reasons = async (jws: string | undefined, at = now) => {
    const result = await verifyIdentity(jws, set, expected, at);
    return result.ok ? "ok" : result.reason;
  };
  assert.equal(await reasons(undefined), "missing");
  assert.equal(await reasons("a.b"), "malformed");
  assert.equal(
    await reasons(first.signer.assertion("s:2", "other.apps.example.test", member, now)),
    "wrong_audience",
  );
  assert.equal(
    await reasons(first.signer.assertion("s:3", audience, member, now - 120_000)),
    "expired",
  );
  const jws = first.signer.assertion("s:4", audience, member, now);
  const [head, body, signature] = jws.split(".");
  const altered = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), roles: ["admin"] }),
  ).toString("base64url");
  assert.equal(await reasons(`${head}.${altered}.${signature}`), "bad_signature");
  const other = new IdentitySigner(
    unsealIdentityKey(
      sealIdentityKey(generateIdentityKey().privateDer, first.jwk.kid, token),
      first.jwk.kid,
      token,
    )!,
    first.jwk.kid,
    "https://elsewhere.test",
  );
  assert.equal(await reasons(other.assertion("s:5", audience, member, now)), "bad_signature");

  // Rotation: a new kid refetches the set once (throttled to one fetch per 10 s).
  const second = signerFor();
  keys.keys.push(second.jwk);
  const before = keys.fetches();
  assert.equal(
    await reasons(second.signer.assertion("s:6", audience, member, now), now + 11_000),
    "ok",
  );
  assert.equal(keys.fetches(), before + 1);
  assert.equal(
    await reasons(signerFor().signer.assertion("s:7", audience, member, now), now + 12_000),
    "unknown_key",
  );
  assert.equal(keys.fetches(), before + 1, "no refetch storm on unknown kids");

  // The server: JSON and an escaped page; plain headers are shown but never trusted.
  const server = createWhoami(
    { audience, issuer, jwksUrl: keys.url, docsUrl: `${issuer}/docs/gateway` },
    set,
  );
  const origin = await listen(server);
  try {
    const identity = first.signer.assertion("s:8", audience, member, Date.now());
    const api = await fetch(`${origin}/api/whoami`, {
      headers: {
        "x-keyway-identity": identity,
        "x-auth-request-user": member.kind === "session" ? member.user.id : "",
        "x-auth-request-name": encodeURIComponent("<b>許</b> 同學"),
        cookie: "secret=1",
      },
    });
    assert.equal(api.status, 200);
    const json = (await api.json()) as {
      verified: boolean;
      claims: { sub: string };
      headers: Record<string, string>;
    };
    assert.equal(json.verified, true);
    assert.equal(json.claims.sub, member.kind === "session" ? member.user.id : "");
    assert.equal(json.headers.cookie, undefined, "only identity headers are echoed");
    const denied = await fetch(`${origin}/api/whoami`);
    assert.equal(denied.status, 401);
    assert.equal(((await denied.json()) as { reason: string }).reason, "missing");

    const page = await fetch(origin, { headers: { "x-keyway-identity": identity } });
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    const html = await page.text();
    assert.ok(html.includes("簽章已驗證"));
    assert.ok(html.includes("&lt;b&gt;許&lt;/b&gt; 同學"), "names are escaped");
    assert.ok(!html.includes("<b>許</b>"));
    assert.ok(html.includes("createRemoteJWKSet"), "the page shows the Node.js snippet");
    const anonymous = await (await fetch(origin)).text();
    assert.ok(anonymous.includes("身分未確認"));
    assert.equal((await fetch(`${origin}/healthz`)).status, 200);
    assert.equal((await fetch(origin, { method: "POST" })).status, 405);
  } finally {
    server.closeAllConnections();
    server.close();
    keys.server.closeAllConnections();
    keys.server.close();
  }
});
