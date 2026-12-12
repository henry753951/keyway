import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  configIssues,
  gatewayConfigSchema,
  type GatewayConfig,
  type GatewayRoute,
} from "../src/features/app-routes/gateway-config.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import {
  changedFields,
  parseSnapshot,
  snapshotOfInput,
} from "../src/features/app-routes/route-snapshot.ts";
import {
  customHostProblem,
  routeHost,
  routeSuffixes,
  type RouteSuffixes,
} from "../src/features/app-routes/suffixes.ts";
import { readConfig } from "../src/lib/config.ts";

const suffixes: RouteSuffixes = {
  wan: "apps.example.com",
  internal: "lan.example.com",
  custom: ["docs.example.org"],
};

test("a custom host is valid only as a full name outside the route suffixes and Keyway's host", () => {
  const context = {
    suffixes: ["apps.example.com", "lan.example.com"],
    reserved: ["id.example.org"],
  };
  assert.equal(customHostProblem("docs.example.org", context), null);
  assert.equal(customHostProblem("docs.apps.example.com", context), "under_suffix");
  assert.equal(customHostProblem("apps.example.com", context), "under_suffix");
  assert.equal(customHostProblem("x.lan.example.com", context), "under_suffix");
  assert.equal(customHostProblem("id.example.org", context), "reserved");
  for (const host of [
    "single",
    "Docs.example.org",
    "a_b.example.org",
    "x.example.c",
    "-a.example.org",
  ])
    assert.equal(customHostProblem(host, context), "invalid", host);
  const tooLong = [1, 2, 3, 4].map(() => "a".repeat(63)).join(".") + ".org";
  assert.equal(customHostProblem(tooLong, context), "invalid");
});

test("routeHost serves a custom host as written and every other route at label.suffix", () => {
  const custom = { hostnameLabel: "docs", ingress: "WAN" as const, customHost: "docs.example.org" };
  assert.equal(routeHost(suffixes, custom), "docs.example.org");
  const plain = { hostnameLabel: "docs", ingress: "WAN" as const, customHost: null };
  assert.equal(routeHost(suffixes, plain), "docs.apps.example.com");
  const internal = { hostnameLabel: "docs", ingress: "INTERNAL" as const, customHost: null };
  assert.equal(routeHost(suffixes, internal), "docs.lan.example.com");
});

const configEnv = {
  DATABASE_URL: "postgresql://localhost:5432/unused_test",
  PUBLIC_ORIGIN: "https://keyway.example.com",
  OTP_SECRET: "test-only".padEnd(32, "x"),
  APP_ROUTE_SUFFIX: "apps.example.com",
  GATEWAY_CONFIG_SIGNING_KEY: "g".repeat(40),
  GATEWAY_AGENT_TOKEN: "t".repeat(32),
};

test("APP_ROUTE_CUSTOM_HOSTS is optional, trimmed and lowercase, and checked at start", () => {
  assert.deepEqual(readConfig(configEnv).APP_ROUTE_CUSTOM_HOSTS, []);
  const hosts = readConfig({
    ...configEnv,
    APP_ROUTE_CUSTOM_HOSTS: " Docs.example.org , wiki.example.net",
  }).APP_ROUTE_CUSTOM_HOSTS;
  assert.deepEqual(hosts, ["docs.example.org", "wiki.example.net"]);
  const refused = (value: Record<string, string>, mentions: string) =>
    assert.throws(
      () => readConfig({ ...configEnv, ...value }),
      (error: Error) => error.message.includes(mentions),
    );
  const bare = {
    DATABASE_URL: configEnv.DATABASE_URL,
    PUBLIC_ORIGIN: configEnv.PUBLIC_ORIGIN,
    OTP_SECRET: configEnv.OTP_SECRET,
  };
  assert.throws(
    () => readConfig({ ...bare, APP_ROUTE_CUSTOM_HOSTS: "docs.example.org" }),
    (error: Error) => error.message.includes("requires APP_ROUTE_SUFFIX"),
  );
  refused({ APP_ROUTE_CUSTOM_HOSTS: "docs.example.org,docs.example.org" }, "lists a host twice");
  refused({ APP_ROUTE_CUSTOM_HOSTS: "docs.apps.example.com" }, "under a route suffix");
  refused({ APP_ROUTE_CUSTOM_HOSTS: "keyway.example.com" }, "PUBLIC_ORIGIN host");
  refused({ APP_ROUTE_CUSTOM_HOSTS: "not_valid" }, "not a valid DNS name");
  refused(
    { APP_ROUTE_INTERNAL_SUFFIX: "lan.example.net", APP_ROUTE_CUSTOM_HOSTS: "x.lan.example.net" },
    "under a route suffix",
  );
});

const route = (host: string, id = randomUUID()): GatewayRoute => ({
  id,
  host,
  ingress: "WAN",
  enabled: true,
  upstream: { scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
  sourceAllowlist: [],
  tokenHeader: null,
  access: { mode: "PUBLIC", members: true },
  rules: [],
});

const config = (routes: GatewayRoute[], customHosts?: string[]): GatewayConfig => ({
  format: 2,
  version: 1,
  issuedAt: "2026-12-08T00:00:00.000Z",
  suffix: "apps.example.com",
  networks: ["10.71.0.0/16"],
  allowAnyUpstream: false,
  routes,
  ...(customHosts ? { customHosts } : {}),
});

test("configIssues accepts a route on an allowed custom host and refuses the rest", () => {
  const ok = configIssues(config([route("docs.example.org")], ["docs.example.org"]));
  assert.deepEqual(ok, { global: [], routes: [] });

  const notListed = configIssues(config([route("docs.example.org")]));
  assert.equal(notListed.routes[0]?.code, "host_invalid");

  const underSuffix = configIssues(config([route("a.apps.example.com")], ["a.apps.example.com"]));
  assert.ok(underSuffix.global.some((item) => item.startsWith("customHosts:")));
  assert.equal(underSuffix.routes[0]?.code, "host_invalid");

  const invalid = configIssues(config([route("bad_host.example.org")], ["bad_host.example.org"]));
  assert.ok(invalid.global.some((item) => item.startsWith("customHosts:")));

  const twice = configIssues(
    config([route("docs.example.org"), route("docs.example.org")], ["docs.example.org"]),
  );
  assert.deepEqual(
    twice.routes.map((issue) => issue.code),
    ["duplicate_host"],
  );
});

test("the signed configuration carries customHosts only when a route uses one", () => {
  const plain = config([route("a.apps.example.com")]);
  assert.equal(gatewayConfigSchema.parse(plain).customHosts, undefined);
  const custom = config([route("docs.example.org")], ["docs.example.org"]);
  assert.deepEqual(gatewayConfigSchema.parse(custom).customHosts, ["docs.example.org"]);
});

test("Traefik asks for the suffix wildcard, or a certificate of its own for a custom host", () => {
  const custom = route("docs.example.org");
  const plain = route("a.apps.example.com");
  const rendered = renderTraefik(routingProjection(config([custom, plain], ["docs.example.org"])), {
    authUrl: "http://127.0.0.1:3001/api/v1/gateway-agent",
    certResolver: "letsencrypt",
  }) as {
    http: { routers: Record<string, { tls: { domains: { main: string }[] } }> };
  };
  assert.deepEqual(rendered.http.routers[`app-${custom.id}`]?.tls.domains, [
    { main: "docs.example.org" },
  ]);
  assert.deepEqual(rendered.http.routers[`app-${plain.id}`]?.tls.domains, [
    { main: "*.apps.example.com" },
  ]);
});

test("routeSuffixes carries the allow-list and old snapshots read with no custom host", () => {
  assert.deepEqual(
    routeSuffixes({
      APP_ROUTE_SUFFIX: "apps.example.com",
      APP_ROUTE_INTERNAL_SUFFIX: undefined,
      APP_ROUTE_CUSTOM_HOSTS: ["docs.example.org"],
    }),
    { wan: "apps.example.com", internal: "apps.example.com", custom: ["docs.example.org"] },
  );

  const current = snapshotOfInput({
    name: "Docs",
    hostnameLabel: "docs",
    ingress: "WAN",
    customHost: "docs.example.org",
    upstream: { scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
    enabled: true,
    access: {
      mode: "PUBLIC",
      externals: { enabled: false },
      members: { enabled: true, rolesOnly: false },
    },
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    category: "未分類",
    rules: [],
    tokenHeader: null,
  });
  const cleared = { ...current, customHost: null };
  assert.deepEqual(changedFields(current, cleared), ["customHost"]);
  const { customHost: _dropped, ...legacy } = current;
  assert.equal(parseSnapshot({ ...legacy, v: 1 })?.customHost, null);
});
