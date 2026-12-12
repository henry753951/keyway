import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  canonicalJson,
  configIssues,
  configProblems,
  networkProblem,
  parseCidr,
  parseGatewayConfig,
  signConfig,
  targetProblem,
  verifyConfig,
  type GatewayConfig,
} from "../src/features/app-routes/gateway-config.ts";
import {
  projectionHash,
  renderTraefik,
  routeRoutingHash,
  routingProjection,
} from "../src/features/app-routes/gateway-routing.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";

/** The route's upstream. */
const addressOf = (route: { upstream: GatewayRoute["upstream"] }) => route.upstream;

const approved = [parseCidr("10.20.0.0/16")!, parseCidr("fd12:3456::/32")!];
/** A deployment's own addresses (GATEWAY_BLOCKED_CIDRS): its cluster API and gateway. */
const operator = [parseCidr("10.43.0.1/32")!, parseCidr("10.20.50.0/24")!];

test("CIDRs must be network addresses; IPv4 and IPv6 both parse", () => {
  assert.equal(parseCidr("10.20.0.0/16")?.text, "10.20.0.0/16");
  assert.equal(parseCidr("10.20.1.0/16"), null, "host bits set");
  assert.equal(parseCidr("10.20.0.0/33"), null);
  assert.equal(parseCidr("example.com/24"), null);
  assert.equal(parseCidr("fd12:3456::/32")?.prefix, 32);
});

test("targets: only IPs inside approved networks, never blocked ranges", () => {
  assert.equal(targetProblem("10.20.50.20", approved), null);
  assert.equal(targetProblem("fd12:3456::5", approved), null);
  assert.equal(targetProblem("10.71.0.1", approved), "network_not_approved");
  assert.equal(targetProblem("8.8.8.8", approved), "network_not_approved");
  assert.equal(targetProblem("nas.local", approved), "not_ip");
  for (const address of ["127.0.0.1", "169.254.169.254", "::1"])
    assert.equal(
      targetProblem(address, [...approved, parseCidr("10.0.0.0/8")!, parseCidr("0.0.0.0/0")!]),
      "blocked_target",
      address,
    );
  assert.equal(
    targetProblem("10.20.50.1", approved, [parseCidr("10.20.50.1/32")!]),
    "blocked_target",
    "operator-blocked addresses such as the node itself",
  );
  // Nothing deployment-specific is built in: private addresses are blocked only when listed.
  const wide = [parseCidr("0.0.0.0/0")!];
  assert.equal(targetProblem("10.43.0.1", wide), null);
  assert.equal(targetProblem("10.43.0.1", wide, operator), "blocked_target");
});

test("approved networks accept public/private IPv4/IPv6 while wholly forbidden ranges remain blocked", () => {
  for (const cidr of [
    "10.20.0.0/16",
    "192.168.1.0/24",
    "140.116.0.0/16",
    "8.0.0.0/7",
    "2001:4860::/32",
    "fd12:3456::/32",
    "0.0.0.0/0",
    "::/0",
  ])
    assert.equal(networkProblem(parseCidr(cidr)!), null, cidr);
  for (const cidr of [
    "127.0.0.0/8",
    "169.254.169.254/32",
    "224.0.0.0/4",
    "::1/128",
    "fd20:ce::254/128",
    "fd00:ec2::254/128",
  ])
    assert.equal(networkProblem(parseCidr(cidr)!), "blocked", cidr);
  // Inside the deployment's blocked ranges is refused; a wider network that contains them is not.
  for (const cidr of ["10.43.0.1/32", "10.20.50.1/32", "10.20.50.0/25"])
    assert.equal(networkProblem(parseCidr(cidr)!, operator), "blocked", cidr);
  assert.equal(networkProblem(parseCidr("10.20.0.0/16")!, operator), null);
  for (const cidr of [
    "140.116.1.0/16",
    "2001:4860::1/32",
    "8.8.8.8/33",
    "2001:4860::/129",
    "example.test/24",
  ])
    assert.equal(parseCidr(cidr), null, cidr);
});

const config: GatewayConfig = {
  format: 2,
  allowAnyUpstream: false,
  version: 3,
  issuedAt: "2026-10-06T00:00:00.000Z",
  suffix: "apps.example.net",
  networks: ["10.20.0.0/16"],
  routes: [
    {
      id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
      host: "notebook.apps.example.net",
      ingress: "INTERNAL",
      enabled: true,
      upstream: {
        scheme: "http",
        host: "10.20.50.20",
        port: 8888,
        insecure: false,
      },
      access: { mode: "SIGN_IN", members: true },
      sourceAllowlist: ["140.116.0.0/16"],
      rules: [
        {
          id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1b01",
          prefix: "/api",
          methods: [],
          requirement: "SIGN_IN_OR_TOKEN",
        },
      ],
      tokenHeader: null,
    },
    {
      id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02",
      host: "status.apps.example.net",
      ingress: "INTERNAL",
      enabled: false,
      upstream: {
        scheme: "https",
        host: "10.20.50.21",
        port: 443,
        insecure: true,
      },
      access: { mode: "PUBLIC", members: true },
      sourceAllowlist: [],
      rules: [],
      tokenHeader: null,
    },
  ],
};

test("registered public networks work with any-mode disabled without bypassing hard or operator blocks", () => {
  for (const [cidr, host] of [
    ["140.116.0.0/16", "140.116.1.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ]) {
    const candidate = {
      ...config,
      networks: [cidr!],
      routes: [{ ...config.routes[0]!, upstream: { ...config.routes[0]!.upstream, host: host! } }],
    };
    assert.deepEqual(configProblems(candidate), []);
    assert.ok(
      configProblems(candidate, [parseCidr(`${host}/${host!.includes(":") ? 128 : 32}`)!]).some(
        (problem) => problem.includes("blocked_target"),
      ),
    );
    assert.ok(
      configProblems({ ...candidate, networks: [] }).some((problem) =>
        problem.includes("network_not_approved"),
      ),
    );
  }
  const wide = [parseCidr("0.0.0.0/0")!, parseCidr("::/0")!];
  for (const host of ["127.0.0.1", "169.254.169.254", "fd20:ce::254"])
    assert.equal(targetProblem(host, wide), "blocked_target", host);
  assert.ok(
    configProblems({ ...config, networks: ["140.116.1.0/16"] }).some((problem) =>
      problem.startsWith("networks:"),
    ),
  );
});

test("Traefik rendering accepts an independent private-Service auth endpoint", () => {
  const authUrl = "http://portal-gateway-agent.kube-system.svc.cluster.local:8082";
  const rendered = renderTraefik(routingProjection(config), {
    authUrl,
    certResolver: "letsencrypt",
  });
  assert.equal(
    rendered.http.services["gateway-auth"] &&
      JSON.stringify(rendered.http.services["gateway-auth"]).includes(authUrl),
    true,
  );
  assert.ok(JSON.stringify(rendered.http.middlewares).includes(`${authUrl}/check?route=`));
});

test("configuration invariants are checked on both sides", () => {
  assert.deepEqual(configProblems(config), []);
  const bad: GatewayConfig = {
    ...config,
    routes: [
      { ...config.routes[0]!, host: "a.b.apps.example.net" },
      { ...config.routes[1]!, host: "login.apps.example.net" },
      {
        ...config.routes[0]!,
        id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a03",
        upstream: { ...addressOf(config.routes[0]!), host: "127.0.0.10" },
      },
    ],
  };
  const problems = configProblems(bad);
  assert.ok(problems.some((item) => item.includes("one label")));
  assert.ok(problems.some((item) => item.endsWith("blocked_target")));
  assert.equal(problems.filter((item) => item.includes("one label")).length, 2);
});

test("signed any-upstream policy permits direct global/private IPv4/IPv6", () => {
  for (const host of ["8.8.8.8", "10.71.0.5", "2001:4860:4860::8888", "fd12:3456::5"]) {
    assert.equal(targetProblem(host, []), "network_not_approved");
    assert.equal(targetProblem(host, [], [], true), null);
    for (const mode of ["PUBLIC", "SIGN_IN"] as const) {
      const candidate = {
        ...config,
        networks: [],
        allowAnyUpstream: true,
        routes: [
          {
            ...config.routes[0]!,
            access: { ...config.routes[0]!.access, mode },
            upstream: { ...config.routes[0]!.upstream, host },
          },
        ],
      };
      assert.deepEqual(configProblems(candidate), []);
      assert.ok(
        configProblems({ ...candidate, allowAnyUpstream: false }).some((problem) =>
          problem.includes("network_not_approved"),
        ),
      );
    }
  }
  for (const any of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "100.100.100.200",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "fe80::1",
      "ff02::1",
      "::ffff:7f00:1",
      "64:ff9b::7f00:1",
      "fd00:ec2::254",
      "fd20:ce::254",
    ]) {
      assert.equal(targetProblem(host, approved, [], any), "blocked_target", `${any}: ${host}`);
    }
    assert.equal(
      targetProblem("10.20.50.2", approved, [parseCidr("10.20.50.2/32")!], any),
      "blocked_target",
    );
    for (const host of [
      "nas.local",
      "http://10.20.0.46",
      "10.20.0.46:5000",
      "fe80::1%eth0",
      "010.0.0.1",
    ])
      assert.equal(targetProblem(host, approved, [], any), "not_ip");
  }
});

test("only any-mode permits unapproved private IPs; the deployment's blocked ranges stay denied", () => {
  for (const host of ["10.42.1.2", "10.43.4.5"]) {
    assert.equal(targetProblem(host, approved, operator), "network_not_approved");
    assert.equal(targetProblem(host, [], operator, true), null);
  }
  for (const any of [false, true]) {
    for (const host of ["10.43.0.1", "10.20.50.1", "10.20.50.100"])
      assert.equal(targetProblem(host, approved, operator, any), "blocked_target");
  }
});

test("signatures cover the canonical body; any change or other key fails", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const body = canonicalJson(config);
  assert.equal(body, canonicalJson(JSON.parse(JSON.stringify(config))));
  const signature = signConfig(body, priv);
  assert.equal(verifyConfig(body, signature, pub), true);
  assert.equal(verifyConfig(body.replace("8888", "8889"), signature, pub), false);
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" });
  assert.equal(verifyConfig(body, signature, other.toString("base64")), false);
  assert.equal(verifyConfig(body, "not-a-signature", pub), false);
});

test("Traefik rendering: one checked router per route plus the reserved paths, one wildcard cert", () => {
  const rendered = renderTraefik(routingProjection(config), {
    authUrl: "http://127.0.0.1:8082",
    certResolver: "letsencrypt",
  });
  const routers = rendered.http.routers as Record<string, Record<string, unknown>>;
  const middlewares = rendered.http.middlewares as Record<string, Record<string, unknown>>;
  const id = "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01";
  const off = "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02";
  assert.deepEqual(Object.keys(routers).sort(), [
    `app-${id}`,
    `app-${id}-keyway`,
    `app-${off}`,
    `app-${off}-keyway`,
  ]);
  const app = routers[`app-${id}`]!;
  assert.equal(app.rule, "Host(`notebook.apps.example.net`)");
  assert.deepEqual(app.middlewares, [`app-${id}-allow`, `app-${id}-check`]);
  const check = middlewares[`app-${id}-check`]!.forwardAuth as Record<string, unknown>;
  assert.equal(
    check.address,
    `http://127.0.0.1:8082/check?route=${id}&r=${routeRoutingHash(config.routes[0]!)}`,
    "the router tells the check which routing it was made for",
  );
  // The hash follows the route's routing fields only.
  const moved = structuredClone(config.routes[0]!);
  addressOf(moved).port = 9999;
  assert.notEqual(routeRoutingHash(moved), routeRoutingHash(config.routes[0]!));
  const policyOnly = structuredClone(config.routes[0]!);
  policyOnly.access.mode = "PUBLIC";
  policyOnly.enabled = false;
  assert.equal(routeRoutingHash(policyOnly), routeRoutingHash(config.routes[0]!));
  assert.ok((check.authResponseHeaders as string[]).includes("X-Keyway-Identity"));
  assert.deepEqual(check.authResponseHeaders, [
    "X-Auth-Request-Kind",
    "X-Auth-Request-User",
    "X-Auth-Request-Email",
    "X-Auth-Request-Preferred-Username",
    "X-Auth-Request-Name",
    "X-Auth-Request-Groups",
    "X-Auth-Request-Picture",
    "X-Keyway-Token-Id",
    "X-Keyway-Identity",
    "Cookie",
    "Authorization",
  ]);
  assert.deepEqual(app.tls, {
    certResolver: "letsencrypt",
    domains: [{ main: "*.apps.example.net" }],
  });
  const reserved = routers[`app-${id}-keyway`]!;
  assert.equal(reserved.rule, "Host(`notebook.apps.example.net`) && PathPrefix(`/_keyway/`)");
  assert.equal(reserved.service, "gateway-auth");
  assert.deepEqual(reserved.middlewares, [`app-${id}-allow`]);
  assert.ok((reserved.priority as number) > (app.priority as number));
  // A switched-off route stays routed: its access check answers with the maintenance page.
  assert.equal(routers[`app-${off}`]!.service, `app-${off}`);
  assert.ok(!JSON.stringify(rendered).includes("maintenance"));
});

test("the routing projection ignores policy and changes with routing", () => {
  const base = projectionHash(routingProjection(config));
  const policyEdits: ((draft: GatewayConfig) => void)[] = [
    (draft) => (draft.routes[0]!.enabled = false),
    (draft) => (draft.routes[0]!.access.mode = "PUBLIC"),
    (draft) => (draft.routes[0]!.rules[0]!.requirement = "TOKEN"),
    (draft) => (draft.routes[0]!.rules[0]!.methods = ["POST"]),
    (draft) => draft.routes[0]!.rules.push({ ...draft.routes[0]!.rules[0]!, prefix: "/x" }),
    (draft) => (draft.version = 4),
    (draft) => (draft.issuedAt = "2026-10-07T00:00:00.000Z"),
  ];
  for (const edit of policyEdits) {
    const draft = structuredClone(config);
    edit(draft);
    assert.equal(projectionHash(routingProjection(draft)), base, edit.toString());
  }
  const routingEdits: ((draft: GatewayConfig) => void)[] = [
    (draft) => (addressOf(draft.routes[0]!).port = 8889),
    (draft) => (draft.routes[0]!.host = "lab.apps.example.net"),
    (draft) => (draft.routes[0]!.ingress = "WAN"),
    (draft) => (draft.routes[0]!.sourceAllowlist = []),
    (draft) => (draft.routes[0]!.tokenHeader = "X-Lab-Token"),
    (draft) => draft.routes.pop(),
  ];
  for (const edit of routingEdits) {
    const draft = structuredClone(config);
    edit(draft);
    assert.notEqual(projectionHash(routingProjection(draft)), base, edit.toString());
  }
  // Quarantined routes are not rendered.
  const skipped = routingProjection(config, new Set([config.routes[0]!.id]));
  assert.deepEqual(
    skipped.routes.map((route) => route.id),
    [config.routes[1]!.id],
  );
});

test("the signed configuration parses strictly", () => {
  assert.deepEqual(parseGatewayConfig(JSON.parse(canonicalJson(config))), config);
  assert.throws(() => parseGatewayConfig({ ...config, format: 1 }));
  // Strict: unknown upstream kinds and missing fields are refused, not defaulted.
  assert.throws(() =>
    parseGatewayConfig({
      ...config,
      routes: [{ ...config.routes[0], upstream: { machineId: "x" } }],
    }),
  );
  const { tokenHeader: _header, ...withoutHeader } = config.routes[0]!;
  assert.throws(() => parseGatewayConfig({ ...config, routes: [withoutHeader] }));
});

test("route issues name the route and a code; only network problems are global", () => {
  const bad = structuredClone(config);
  bad.routes[1]!.host = bad.routes[0]!.host;
  addressOf(bad.routes[0]!).host = "127.0.0.1";
  const issues = configIssues(bad);
  assert.deepEqual(issues.global, []);
  assert.deepEqual(
    issues.routes.map((issue) => [issue.routeId, issue.code]),
    [
      [bad.routes[0]!.id, "blocked_target"],
      [bad.routes[1]!.id, "duplicate_host"],
    ],
  );
  assert.deepEqual(configIssues({ ...config, networks: ["127.0.0.0/8"] }).global, [
    "networks: invalid or blocked",
  ]);
});
