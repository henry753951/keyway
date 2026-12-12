import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  compileRules,
  matchPath,
  PolicyTable,
  requirementFor,
} from "../src/features/app-routes/access-policy.ts";
import type { GatewayConfig, GatewayRule } from "../src/features/app-routes/gateway-config.ts";

const rule = (
  prefix: string,
  requirement: GatewayRule["requirement"],
  methods: GatewayRule["methods"] = [],
): GatewayRule => ({ id: randomUUID(), prefix, methods, requirement });

test("the rule matcher: longest prefix, then method-specific, then configured order", () => {
  const rules = [
    rule("/api", "SIGN_IN_OR_TOKEN"),
    rule("/api/public", "PUBLIC"),
    rule("/api", "TOKEN", ["POST", "DELETE"]),
    rule("/api/public/admin", "SIGN_IN"),
    rule("/hooks", "TOKEN", ["POST"]),
    rule("/hooks", "PUBLIC", ["POST", "GET"]),
  ];
  const matcher = compileRules({
    access: { mode: "SIGN_IN", members: true },
    rules,
  });
  const table: [path: string, method: string, requirement: string, ruleIndex: number | null][] = [
    ["/", "GET", "SIGN_IN", null],
    ["/apix", "GET", "SIGN_IN", null],
    ["/ap", "GET", "SIGN_IN", null],
    ["/api", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/items", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/items", "POST", "TOKEN", 2],
    ["/api/items", "DELETE", "TOKEN", 2],
    ["/api/items", "PUT", "SIGN_IN_OR_TOKEN", 0],
    ["/api/public", "POST", "PUBLIC", 1],
    ["/api/public/x", "GET", "PUBLIC", 1],
    ["/api/publicity", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/public/admin", "GET", "SIGN_IN", 3],
    ["/api/public/admin/users", "POST", "SIGN_IN", 3],
    ["/API", "GET", "SIGN_IN", null],
    // Two method rules on one prefix: the first configured wins where both apply.
    ["/hooks", "POST", "TOKEN", 4],
    ["/hooks", "GET", "PUBLIC", 5],
    ["/hooks", "HEAD", "PUBLIC", 5], // HEAD is decided as GET
  ];
  for (const [path, method, requirement, ruleIndex] of table) {
    const result = requirementFor(matcher, path, method);
    assert.equal(result.requirement, requirement, `${method} ${path}`);
    assert.equal(
      result.ruleId,
      ruleIndex === null ? null : rules[ruleIndex]!.id,
      `${method} ${path}`,
    );
  }
  const open = compileRules({
    access: { mode: "PUBLIC", members: true },
    rules: [],
  });
  assert.equal(requirementFor(open, "/anything", "POST").requirement, "PUBLIC");
});

test("paths are decoded for matching, and ambiguous ones are refused", () => {
  assert.equal(matchPath("/api/items?x=1"), "/api/items");
  assert.equal(matchPath("/%61pi"), "/api", "an escaped letter cannot dodge a rule");
  assert.equal(matchPath("/caf%C3%A9"), "/café");
  for (const uri of [
    "",
    "api",
    "/api%2fsecret",
    "/api%2Fsecret",
    "/api%5csecret",
    "/api%2e%2e/x",
    "/api%252fsecret",
    "/api//secret",
    "/api\\secret",
    "/api/../admin",
    "/./api",
    "/api/.",
    "/%E0%A4%A",
    "/api;jsessionid=1",
    "/api%3bx",
    "/api%3Bx",
    "/api%00",
    "/admin;/x",
  ])
    assert.equal(matchPath(uri), null, uri);
});

test("the policy table serves enabled, unquarantined routes by host for the sign-in callback", () => {
  const route = (label: string, enabled = true): GatewayConfig["routes"][number] => ({
    id: randomUUID(),
    host: `${label}.apps.example.test`,
    ingress: "INTERNAL",
    enabled,
    upstream: { scheme: "http", host: "10.20.0.5", port: 80, insecure: false },
    sourceAllowlist: [],
    tokenHeader: null,
    access: { mode: "SIGN_IN", members: true },
    rules: [],
  });
  const routes = [route("a"), route("b", false), route("c")];
  const policy = new PolicyTable(
    {
      format: 2,
      version: 4,
      issuedAt: new Date().toISOString(),
      suffix: "apps.example.test",
      networks: ["10.20.0.0/16"],
      allowAnyUpstream: false,
      routes,
    },
    new Map([[routes[2]!.id, "wan_disabled"]]),
  );
  assert.equal(policy.version, 4);
  assert.equal(policy.servedOn("a.apps.example.test")?.route.id, routes[0]!.id);
  assert.equal(policy.servedOn("b.apps.example.test"), undefined, "switched off");
  assert.equal(policy.servedOn("c.apps.example.test"), undefined, "quarantined");
  assert.equal(policy.routes.size, 3, "the check still knows every route, to answer for it");
});

test("listing methods never opens the others, HEAD is GET, and case never widens access", () => {
  const route = (rules: GatewayRule[], mode: "PUBLIC" | "SIGN_IN" = "PUBLIC") =>
    compileRules({ access: { mode, members: true }, rules });
  const need = (matcher: ReturnType<typeof compileRules>, path: string, method = "GET") =>
    requirementFor(matcher, path, method);

  // Only GET is opened at /files: other methods there need every rule and the default at once.
  const files = route(
    [rule("/files", "PUBLIC", ["GET"]), rule("/files", "TOKEN", ["POST"])],
    "SIGN_IN",
  );
  assert.equal(need(files, "/files/a").requirement, "PUBLIC");
  assert.equal(need(files, "/files/a", "HEAD").requirement, "PUBLIC");
  assert.equal(need(files, "/files/a", "POST").requirement, "TOKEN");
  assert.equal(
    need(files, "/files/a", "DELETE").requirement,
    "DENY",
    "sign-in (default) and token (POST) cannot both hold",
  );
  const one = route([rule("/upload", "PUBLIC", ["GET"])], "SIGN_IN");
  assert.equal(need(one, "/upload", "PUT").requirement, "SIGN_IN", "not the open GET rule");
  const open = route([rule("/x", "SIGN_IN", ["POST"])], "PUBLIC");
  assert.equal(need(open, "/x", "PUT").requirement, "SIGN_IN", "stricter than the public default");
  assert.equal(need(open, "/y", "PUT").requirement, "PUBLIC", "other prefixes are unaffected");
  // A rule for every method at the prefix still covers unlisted methods.
  const generic = route([rule("/a", "TOKEN", ["POST"]), rule("/a", "SIGN_IN_OR_TOKEN")], "SIGN_IN");
  assert.equal(need(generic, "/a", "PUT").requirement, "SIGN_IN_OR_TOKEN");
  // A rule listing only HEAD is a GET rule.
  const head = route([rule("/h", "TOKEN", ["HEAD"])]);
  assert.equal(need(head, "/h", "GET").requirement, "TOKEN");

  // Case: an app that ignores case must not see `/ADMIN` as public when `/admin` is protected.
  const admin = route([rule("/admin", "SIGN_IN")]);
  assert.equal(need(admin, "/ADMIN").requirement, "SIGN_IN");
  assert.equal(need(admin, "/Admin/users").requirement, "SIGN_IN");
  assert.equal(need(admin, "/administer").requirement, "PUBLIC");
  // A case-sensitive app must not see `/Public` opened by a rule for `/public`.
  const pub = route([rule("/public", "PUBLIC")], "SIGN_IN");
  assert.equal(need(pub, "/public").requirement, "PUBLIC");
  assert.equal(need(pub, "/PUBLIC").requirement, "SIGN_IN");
  // Two spellings of one prefix must both hold.
  const twice = route([rule("/Api", "SIGN_IN"), rule("/api", "TOKEN")]);
  assert.equal(need(twice, "/api").requirement, "DENY");
  assert.equal(need(twice, "/API").requirement, "DENY");
  // Folding only ever adds rules that must also hold: case-variants of a path never get more
  // than the exact spelling allows.
  const rank = { PUBLIC: 7, SIGN_IN_OR_TOKEN: 6, SIGN_IN: 2, TOKEN: 4, DENY: 0 } as const;
  const requirements = ["PUBLIC", "SIGN_IN", "SIGN_IN_OR_TOKEN", "TOKEN"] as const;
  for (const a of requirements)
    for (const mode of ["PUBLIC", "SIGN_IN"] as const) {
      const matcher = route([rule("/p", a)], mode);
      for (const path of ["/P", "/P/x", "/pX"])
        assert.equal(
          rank[need(matcher, path).requirement] & ~rank[mode],
          0,
          `${a}/${mode} ${path}: no looser than the default where the exact rule does not match`,
        );
    }
});
