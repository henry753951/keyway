import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  acceptAccess,
  keepLocalSessions,
  type LocalSession,
} from "../src/features/app-routes/agent-access-state.ts";
import { acceptConfig } from "../src/features/app-routes/agent-config.ts";
import {
  discoverIngressCidrs,
  runtimeBlockedCidrs,
} from "../src/features/app-routes/agent-ingress.ts";
import { isOutage, outageTracker } from "../src/features/app-routes/agent-outage.ts";
import {
  streamQuery,
  streamReplySchema,
} from "../src/features/app-routes/agent-stream-protocol.ts";
import { AccessIndex } from "../src/features/app-routes/gateway-access.ts";
import { canonicalJson, signConfig } from "../src/features/app-routes/gateway-config.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");

/** Applied with every route served. */
const served = (decision: ReturnType<typeof acceptConfig>) =>
  "config" in decision && decision.quarantined.length === 0;
/** Applied, with the one route quarantined for this reason. */
const quarantinedFor = (decision: ReturnType<typeof acceptConfig>, code: string) =>
  "config" in decision && decision.quarantined.some((error) => error.code === code);

function signed(version: number, upstreamHost = "10.20.50.20", key = priv) {
  const body = canonicalJson({
    format: 2,
    version,
    issuedAt: "2026-10-06T00:00:00.000Z",
    suffix: "apps.example.net",
    networks: ["10.20.0.0/16"],
    allowAnyUpstream: false,
    routes: [
      {
        id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
        host: "notebook.apps.example.net",
        ingress: "INTERNAL",
        enabled: true,
        upstream: { scheme: "http", host: upstreamHost, port: 8888, insecure: false },
        sourceAllowlist: [],
        tokenHeader: null,
        access: { mode: "SIGN_IN", members: true },
        rules: [],
      },
    ],
  });
  return { version, body, signature: signConfig(body, key) };
}

test("the agent applies only signed, valid, newer configurations", () => {
  assert.ok(served(acceptConfig(signed(2), null, pub, undefined)));
  assert.ok(served(acceptConfig(signed(2), 2, pub, undefined)), "same version is idempotent");
  assert.deepEqual(acceptConfig(signed(1), 2, pub, undefined), { refused: "older_version" });
  const otherKey = generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64");
  assert.deepEqual(acceptConfig(signed(3, "10.20.50.20", otherKey), 2, pub, undefined), {
    refused: "bad_signature",
  });
  const tampered = { ...signed(3), version: 4 };
  assert.deepEqual(acceptConfig(tampered, 2, pub, undefined), { refused: "version_mismatch" });
});

test("independent ingress discovery blocks both pod families and service aliases without blocking other apps", async () => {
  const addresses: Record<string, string[]> = {
    "ingress-pods.test": ["10.42.0.50", "fd12:3456::50"],
    "traefik-service.test": ["10.43.2.10"],
    "agent-service.test": ["10.43.2.11"],
  };
  const blocked = await discoverIngressCidrs(Object.keys(addresses), async (host, family) =>
    addresses[host]!.filter((ip) => ip.includes(":") === (family === 6)),
  );
  for (const host of Object.values(addresses).flat()) {
    const data = JSON.parse(signed(8).body);
    data.allowAnyUpstream = true;
    data.routes[0].upstream.host = host;
    const body = canonicalJson(data);
    const decision = acceptConfig(
      { version: 8, body, signature: signConfig(body, priv) },
      null,
      pub,
      blocked,
    );
    assert.ok(quarantinedFor(decision, "blocked_target"));
  }
  assert.ok(served(acceptConfig(signed(8, "10.20.50.20"), null, pub, blocked)));
  assert.ok(served(acceptConfig(signed(8, "10.20.50.21"), null, pub, blocked)));
});

test("ingress DNS refuses missing, invalid or partially failed proof; absent IPv6 records are supported", async () => {
  const noData = Object.assign(new Error("no records"), { code: "ENODATA" });
  assert.equal(
    await discoverIngressCidrs(["ingress.test"], async (_host, family) => {
      if (family === 6) throw noData;
      return ["10.42.0.50"];
    }),
    "10.42.0.50/32",
  );
  await assert.rejects(discoverIngressCidrs(["ingress.test"], async () => []));
  await assert.rejects(discoverIngressCidrs(["ingress.test"], async () => ["not-an-ip"]));
  await assert.rejects(
    discoverIngressCidrs(["ingress.test"], async (_host, family) => {
      if (family === 6) throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
      return ["10.42.0.50"];
    }),
  );
});

test("even a correctly signed configuration cannot target blocked addresses", () => {
  const decision = acceptConfig(signed(3, "10.20.50.1"), 2, pub, "10.20.50.1/32");
  assert.ok(quarantinedFor(decision, "blocked_target"));
  const outside = acceptConfig(signed(3, "192.168.1.5"), 2, pub, undefined);
  assert.ok(quarantinedFor(outside, "network_not_approved"));
});

test("agent accepts canonical signed public approval CIDRs in restricted mode and still rejects controls/self", () => {
  const candidate = (network: string, host: string) => {
    const data = JSON.parse(signed(8).body);
    data.networks = [network];
    data.routes[0].upstream.host = host;
    const body = canonicalJson(data);
    return { version: 8, body, signature: signConfig(body, priv) };
  };
  for (const [cidr, host] of [
    ["140.116.0.0/16", "140.116.1.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ] as const) {
    assert.ok(served(acceptConfig(candidate(cidr, host), null, pub, undefined)));
    assert.ok(
      !served(
        acceptConfig(candidate(cidr, host), null, pub, `${host}/${host.includes(":") ? 128 : 32}`),
      ),
    );
  }
  for (const [cidr, host] of [
    ["0.0.0.0/0", "127.0.0.1"],
    ["0.0.0.0/0", "169.254.169.254"],
    ["::/0", "fd20:ce::254"],
    ["140.116.1.0/16", "140.116.1.2"],
    ["2001:4860::1/32", "2001:4860::8888"],
  ] as const)
    assert.ok(!served(acceptConfig(candidate(cidr, host), null, pub, undefined)), host);
  // The deployment's own addresses are blocked through GATEWAY_BLOCKED_CIDRS.
  assert.ok(!served(acceptConfig(candidate("0.0.0.0/0", "10.43.0.1"), null, pub, "10.43.0.1/32")));
});

test("access freshness uses the signed timestamp across reloads, rejecting malformed, future and older states", () => {
  const now = Date.now();
  const envelope = (generation: number, issuedAt: number) => {
    const body = canonicalJson({
      format: 2,
      generation,
      issuedAt: new Date(issuedAt).toISOString(),
      sessions: [],
      guests: [],
      users: [],
      tokens: [],
      routes: [],
    });
    return { generation, body, signature: signConfig(body, priv) };
  };
  const stored = envelope(5, now - 300_000);
  const restored = acceptAccess(JSON.parse(JSON.stringify(stored)), null, pub, now)!;
  assert.equal(new AccessIndex(restored).fresh(now), false, "reload must not reset the signed age");
  assert.equal(new AccessIndex(restored).fresh(now - 1), true);
  assert.equal(acceptAccess(envelope(4, now), 5, pub, now), null);
  assert.equal(acceptAccess(envelope(5, now + 1), 5, pub, now), null);
  assert.equal(acceptAccess({ ...stored, body: "{}" }, 5, pub, now), null, "tampered");
  assert.equal(
    acceptAccess({ generation: 5, body: "{", signature: signConfig("{", priv) }, 5, pub, now),
    null,
  );
  assert.equal(
    acceptAccess({ generation: 5, body: "{}", signature: signConfig("{}", priv) }, 5, pub, now),
    null,
  );
  const refreshed = acceptAccess(envelope(5, now), 5, pub, now)!;
  assert.equal(
    new AccessIndex(refreshed).fresh(now),
    true,
    "new signed timestamp can refresh the same generation",
  );
});

test("the agent requires the signed any-upstream flag and rechecks every blocked target independently", () => {
  const candidate = (host: string, allowAnyUpstream?: boolean) => {
    const data = JSON.parse(signed(8).body);
    data.networks = [];
    data.routes[0].upstream.host = host;
    if (allowAnyUpstream !== undefined) data.allowAnyUpstream = allowAnyUpstream;
    const body = canonicalJson(data);
    return { version: 8, body, signature: signConfig(body, priv) };
  };
  for (const host of [
    "8.8.8.8",
    "10.71.0.5",
    "2001:4860:4860::8888",
    "fd12:3456::5",
    "10.42.1.2",
    "10.43.4.5",
  ]) {
    assert.ok(!served(acceptConfig(candidate(host), null, pub, undefined)));
    assert.ok(served(acceptConfig(candidate(host, true), null, pub, undefined)));
    const unsigned = candidate(host);
    unsigned.body = candidate(host, true).body;
    assert.deepEqual(acceptConfig(unsigned, null, pub, undefined), { refused: "bad_signature" });
  }
  for (const mode of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "224.0.0.1",
      "::1",
      "ff02::1",
      "::ffff:7f00:1",
      "fd00:ec2::254",
      "fd20:ce::254",
    ])
      assert.ok(!served(acceptConfig(candidate(host, mode), null, pub, undefined)), host);
    assert.ok(!served(acceptConfig(candidate("10.20.50.2", mode), null, pub, "10.20.50.2/32")));
  }
  const interfaces = {
    eth0: [
      {
        address: "10.42.1.2",
        family: "IPv4" as const,
        netmask: "255.255.0.0",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "10.42.1.2/16",
      },
      {
        address: "fd12:3456::5",
        family: "IPv6" as const,
        netmask: "ffff:ffff:ffff:ffff::",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "fd12:3456::5/64",
        scopeid: 0,
      },
    ],
  };
  const blocked = runtimeBlockedCidrs("203.0.113.9/32", interfaces);
  assert.equal(blocked, "203.0.113.9/32,10.42.1.2/32,fd12:3456::5/128");
  for (const mode of [false, true]) {
    for (const host of ["10.42.1.2", "fd12:3456::5", "203.0.113.9"]) {
      const decision = acceptConfig(candidate(host, mode), null, pub, blocked);
      assert.ok(quarantinedFor(decision, "blocked_target"), host);
    }
  }
  for (const host of ["10.42.1.3", "fd12:3456::6", "10.43.4.5"])
    assert.ok(served(acceptConfig(candidate(host, true), null, pub, blocked)), host);
});

test("a brief API outage (rolling restart) never reaches the heartbeat", () => {
  const outage = outageTracker(90_000);
  outage.fail(0);
  outage.fail(30_000);
  assert.equal(outage.lasting(60_000), false);
  assert.equal(outage.lasting(90_000), true);
  outage.ok();
  assert.equal(outage.lasting(200_000), false);
  assert.equal(isOutage("api: access state unavailable"), true);
  assert.equal(isOutage("api: access state HTTP 502"), true);
  assert.equal(isOutage("api: HTTP 503"), true);
  assert.equal(isOutage("api: access state refused"), false);
  assert.equal(isOutage("api: signature_invalid"), false);
});

test("one route this agent cannot serve is quarantined; the rest of the version applies", () => {
  const ids = [
    "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
    "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02",
    "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a03",
  ];
  const data = JSON.parse(signed(9).body);
  const base = data.routes[0];
  data.routes = [
    {
      ...base,
      id: ids[0],
      host: "keep.apps.example.net",
      upstream: { ...base.upstream, port: 81 },
    },
    { ...base, id: ids[1], host: "wan.apps.example.net", ingress: "WAN" },
    {
      ...base,
      id: ids[2],
      host: "self.apps.example.net",
      upstream: { ...base.upstream, host: "10.20.50.9" },
    },
  ];
  const body = canonicalJson(data);
  const decision = acceptConfig(
    { version: 9, body, signature: signConfig(body, priv) },
    8,
    pub,
    "10.20.50.9/32",
    false,
  );
  assert.ok("config" in decision);
  assert.equal(decision.config.routes.length, 3, "the signed version is applied as a whole");
  assert.deepEqual(decision.quarantined, [
    { routeId: ids[1], code: "wan_disabled" },
    { routeId: ids[2], code: "blocked_target" },
  ]);
  const withWan = acceptConfig(
    { version: 9, body, signature: signConfig(body, priv) },
    8,
    pub,
    "10.20.50.9/32",
    true,
  );
  assert.ok("config" in withWan);
  assert.deepEqual(withWan.quarantined, [{ routeId: ids[2], code: "blocked_target" }]);
  // A problem with the whole configuration still refuses it.
  data.networks = ["127.0.0.0/8"];
  const broken = canonicalJson(data);
  assert.deepEqual(
    acceptConfig(
      { version: 9, body: broken, signature: signConfig(broken, priv) },
      8,
      pub,
      undefined,
    ),
    { refused: "invalid: networks: invalid or blocked" },
  );
});

test("the stream query carries the acks and what not to send again", () => {
  const digest = "a".repeat(64);
  const parse = (query: string) => Object.fromEntries(new URLSearchParams(query));
  assert.deepEqual(
    parse(streamQuery({ agentId: "gw-1", applied: null, seen: null, access: null, probe: 0 })),
    { agent: "gw-1", probe: "0" },
    "a new agent asks for everything",
  );
  assert.deepEqual(
    parse(
      streamQuery({
        agentId: "gw-1",
        applied: 4,
        seen: 4,
        access: { generation: 17, digest },
        probe: 3,
        version: "v0.1.85",
      }),
    ),
    {
      agent: "gw-1",
      probe: "3",
      version: "v0.1.85",
      config: "4",
      access: "17",
      digest,
      delta: "1",
    },
  );
  assert.equal(
    parse(streamQuery({ agentId: "gw-1", applied: 4, seen: 5, access: null, probe: 0 })).seen,
    "5",
    "a refused newer version is not sent again",
  );
  assert.equal(
    streamReplySchema.safeParse({ access: { generation: 1, body: "{}", signature: "x" } }).success,
    true,
  );
  assert.equal(streamReplySchema.safeParse({ access: {} }).success, false);
});

test("a local sign-in stays until a state at its generation decides it, whenever that was signed", () => {
  const user = {
    id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1c01",
    username: "m",
    email: "m@x",
    roles: [],
  };
  const route = "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01";
  const now = Date.now();
  const state = (generation: number, issuedAt: number, withSession: boolean) =>
    new AccessIndex({
      format: 2,
      generation,
      issuedAt: new Date(issuedAt).toISOString(),
      guests: [],
      users: withSession ? [user] : [],
      sessions: withSession
        ? [
            {
              hash: "a".repeat(64),
              route,
              kind: "member",
              principal: user.id,
              expiresAt: now + 60_000,
            },
          ]
        : [],
      tokens: [],
      routes: [{ id: route, roles: null }],
    });
  const local = new Map<string, LocalSession>([
    [
      "a".repeat(64),
      {
        generation: 8,
        at: now,
        row: {
          hash: "a".repeat(64),
          route,
          kind: "member",
          principal: user.id,
          expiresAt: now + 60_000,
        },
        principal: user,
      },
    ],
  ]);
  // Generation 7, signed after the sign-in (a cached build re-signed): it predates the session.
  const older = state(7, now + 5_000, false);
  keepLocalSessions(older, local);
  assert.ok(older.sessions.has("a".repeat(64)), "kept: an older generation knows nothing of it");
  assert.equal(local.size, 1);
  // Generation 8 without it: revoked meanwhile, so it goes.
  const revoked = state(8, now - 1_000, false);
  keepLocalSessions(revoked, local);
  assert.equal(revoked.sessions.has("a".repeat(64)), false);
  assert.equal(local.size, 0);
  // From an API that does not send the generation, the signing time still decides.
  local.set("b".repeat(64), {
    generation: null,
    at: now,
    row: {
      hash: "b".repeat(64),
      route,
      kind: "member",
      principal: user.id,
      expiresAt: now + 60_000,
    },
    principal: user,
  });
  keepLocalSessions(state(9, now - 1, false), local);
  assert.equal(local.size, 1);
  keepLocalSessions(state(9, now + 1, false), local);
  assert.equal(local.size, 0);
});

test("administrative suffix pin rejects missing or mismatched signed zones", () => {
  const zone = "mgmt.example.net";
  const current = signed(1);
  assert.deepEqual(acceptConfig(current, null, pub, undefined, true, zone), {
    refused: "admin_suffix_mismatch",
  });
  const body = canonicalJson({ ...JSON.parse(current.body), zones: true, infraSuffix: zone });
  const withInfra = { version: 1, body, signature: signConfig(body, priv) };
  assert.ok(served(acceptConfig(withInfra, null, pub, undefined, true, zone)));
  assert.deepEqual(acceptConfig(withInfra, null, pub, undefined, true, "other.example.net"), {
    refused: "admin_suffix_mismatch",
  });
});
