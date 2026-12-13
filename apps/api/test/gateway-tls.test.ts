import assert from "node:assert/strict";
import test from "node:test";
import { agentSettingsSchema } from "../src/features/app-routes/agent-settings.ts";
import { hostCertificateMonitor } from "../src/features/app-routes/agent-tls-check.ts";
import { renderTraefik, type RoutingRoute } from "../src/features/app-routes/gateway-routing.ts";

test("gateway options opt in explicitly and reject malformed suffixes", () => {
  const settings = {
    KEYWAY_INTERNAL_URL: "https://internal.example.test",
    KEYWAY_PUBLIC_ORIGIN: "https://portal.example.test",
    GATEWAY_AGENT_TOKEN: "x".repeat(32),
    GATEWAY_CONFIG_PUBLIC_KEY: "x".repeat(44),
  };
  assert.equal(agentSettingsSchema.parse(settings).GATEWAY_TLS_MODE, "wildcard");
  assert.equal(
    agentSettingsSchema.safeParse({ ...settings, GATEWAY_ADMIN_SUFFIX: "*.example.test" }).success,
    false,
  );
  assert.equal(
    agentSettingsSchema.safeParse({
      ...settings,
      GATEWAY_TLS_MODE: "per-host",
      GATEWAY_ADMIN_SUFFIX: "mgmt.example.test",
    }).success,
    true,
  );
});

test("per-host ACME uses exact WAN names on both routers and never publishes internal names", () => {
  const routes = ["lab.apps", "lab.user.apps", "host.mgmt", "custom.domain", "local.internal"].map(
    (name, i): RoutingRoute => ({
      id: String(i),
      host: name + ".example.test",
      ingress: i === 4 ? "INTERNAL" : "WAN",
      sourceAllowlist: [],
      upstream: { scheme: "http", host: "192.0.2.55", port: 80, insecure: false },
      tokenHeader: null,
    }),
  );
  const result = renderTraefik(
    { routes, suffix: "apps.example.test", infraSuffix: "mgmt.example.test" },
    { authUrl: "http://127.0.0.1:8082", certResolver: "le", tlsMode: "per-host" },
  );
  for (const route of routes) {
    for (const suffix of ["", "-keyway"]) {
      const router = result.http.routers[`app-${route.id}${suffix}`] as { tls: unknown };
      assert.deepEqual(
        router.tls,
        route.ingress === "WAN" ? { certResolver: "le", domains: [{ main: route.host }] } : {},
      );
    }
  }
});

test("WAN expiry rotates bounded batches, removes old names and reports unknown on partial failure", async () => {
  const hosts = Array.from({ length: 10 }, (_, i) => `host${i}.example.test`);
  const seen: string[] = [];
  const monitor = hostCertificateMonitor("localhost:443", async (probe, name, expected) => {
    assert.equal(probe, "localhost:443");
    assert.equal(name, expected);
    seen.push(name);
    if (name === "failed.example.test") throw new Error("handshake");
    return name === hosts[9] ? "2027-01-01T00:00:00.000Z" : "2028-01-01T00:00:00.000Z";
  });
  assert.equal(await monitor(hosts), null);
  assert.equal(seen.length, 8);
  assert.equal(await monitor(hosts), "2027-01-01T00:00:00.000Z");
  assert.equal(await monitor(hosts.slice(0, 2)), "2028-01-01T00:00:00.000Z");
  assert.equal(await monitor([hosts[0]!, "failed.example.test"]), null);
  assert.equal(await monitor([]), null);
});
