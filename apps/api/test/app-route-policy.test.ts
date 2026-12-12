import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Db } from "../src/lib/db.ts";
import { readConfig } from "../src/lib/config.ts";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import { checkRouteInput, type RouteInput } from "../src/features/app-routes/store.ts";
import { desiredConfig, settle } from "../src/features/app-routes/config-compiler.ts";

const db = {
  upstreamNetwork: {
    async findMany() {
      return [];
    },
  },
  appRoute: {
    async findMany() {
      return [];
    },
  },
  role: {
    async count() {
      return 0;
    },
  },
} as unknown as Db;
const address = { scheme: "http", host: "8.8.8.8", port: 80, insecure: false } as const;
const input: RouteInput = {
  name: "Example",
  ingress: "INTERNAL",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "8.8.8.8", port: 80, insecure: false },
  enabled: false,
  access: {
    mode: "PUBLIC",
    externals: { enabled: false },
    members: { enabled: true, rolesOnly: false },
  },
  accessRoles: [],
  directoryRoles: [],
  listed: false,
  category: "未分類",
  sourceAllowlist: [],
};
const options = {
  suffixes: { wan: "apps.example.test", internal: "apps.example.test", custom: [] },
  authHost: "auth.example.test",
  // This deployment's own gateway and cluster addresses.
  blocked: "10.43.0.1/32,10.20.50.0/24",
};

test("server input validation allows unregistered IPs only in the enabled mode, retaining all denials", async () => {
  for (const host of ["8.8.8.8", "10.71.0.5", "2001:4860:4860::8888", "fd12:3456::5"]) {
    for (const mode of ["PUBLIC", "SIGN_IN"] as const) {
      const access = {
        mode,
        externals: { enabled: false },
        members: { enabled: true, rolesOnly: false },
      };
      const route = { ...input, access, upstream: { ...address, host } };
      assert.deepEqual(await checkRouteInput(db, route, options), {
        problem: "network_not_approved",
      });
      assert.deepEqual(await checkRouteInput(db, route, { ...options, allowAnyUpstream: true }), {
        sourceAllowlist: [],
      });
    }
  }
  for (const allowAnyUpstream of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "fd20:ce::254",
      "224.0.0.1",
      "10.43.0.1",
      "10.20.50.1",
      "10.20.50.100",
      "10.20.50.101",
      "10.20.50.102",
      "10.20.50.2",
      "::1",
      "ff02::1",
    ])
      assert.deepEqual(
        await checkRouteInput(
          db,
          { ...input, upstream: { ...address, host } },
          { ...options, allowAnyUpstream },
        ),
        { problem: "blocked_target" },
      );
    assert.deepEqual(
      await checkRouteInput(
        db,
        { ...input, upstream: { ...address, host: "example.test" } },
        { ...options, allowAnyUpstream },
      ),
      { problem: "not_ip" },
    );
  }
});

test("server allows unblocked private IPs in any-mode, and only there", async () => {
  for (const host of ["10.42.1.2", "10.43.4.5"]) {
    const route = { ...input, upstream: { ...address, host } };
    assert.deepEqual(await checkRouteInput(db, route, options), {
      problem: "network_not_approved",
    });
    assert.deepEqual(await checkRouteInput(db, route, { ...options, allowAnyUpstream: true }), {
      sourceAllowlist: [],
    });
  }
});

test("the compiled configuration carries the deployment policy", async () => {
  assert.equal((await desiredConfig(db, options.suffixes)).allowAnyUpstream, false);
  const desired = await desiredConfig(db, options.suffixes, true);
  const { config: body } = settle(desired, options.blocked, []);
  assert.equal(body.allowAnyUpstream, true);
  assert.deepEqual(body.networks, []);
});

test("restricted-mode route validation permits only explicitly registered public IPv4/IPv6 targets", async () => {
  const approvedDb = {
    ...db,
    upstreamNetwork: {
      async findMany() {
        return [{ cidr: "140.116.0.0/16" }, { cidr: "2001:4860::/32" }, { cidr: "0.0.0.0/0" }];
      },
    },
  } as unknown as Db;
  for (const host of ["140.116.1.2", "2001:4860::8888"]) {
    const route = { ...input, upstream: { ...address, host } };
    assert.deepEqual(await checkRouteInput(approvedDb, route, options), { sourceAllowlist: [] });
    assert.deepEqual(await checkRouteInput(db, route, options), {
      problem: "network_not_approved",
    });
  }
  for (const host of [
    "127.0.0.1",
    "169.254.169.254",
    "fd20:ce::254",
    "10.43.0.1",
    "10.20.50.1",
    "10.20.50.100",
    "10.20.50.101",
    "10.20.50.102",
    "10.20.50.2",
  ])
    assert.deepEqual(
      await checkRouteInput(approvedDb, { ...input, upstream: { ...address, host } }, options),
      { problem: "blocked_target" },
    );
});

test("overview exposes the deployment policy without claiming activation", async () => {
  const overviewDb = {
    ...db,
    application: {
      async findMany() {
        return [];
      },
    },
    nasAccount: {
      async count() {
        return 0;
      },
    },
    role: {
      async findMany() {
        return [];
      },
    },
    gatewayConfigVersion: {
      async findFirst() {
        return null;
      },
    },
    gatewayAgentReport: {
      async findMany() {
        return [];
      },
    },
    gatewayAuthState: {
      async findUnique() {
        return { id: 1, generation: 4n };
      },
    },
    async $transaction(run: (tx: unknown) => Promise<unknown>) {
      return run({
        gatewayConfigVersion: {
          async findFirst() {
            return null;
          },
        },
        upstreamNetwork: {
          async create({ data }: { data: { cidr: string; label: string } }) {
            return { id: crypto.randomUUID(), ...data };
          },
        },
        auditEvent: { async create() {} },
      });
    },
  } as unknown as Db;
  for (const enabled of [false, true]) {
    const app = new OpenAPIHono();
    const config = readConfig({
      DATABASE_URL: "postgresql://localhost:5432/unused_test",
      PUBLIC_ORIGIN: "http://localhost:5173",
      OTP_SECRET: "test-only".padEnd(32, "x"),
      GATEWAY_ALLOW_ANY_UPSTREAM: String(enabled),
      GATEWAY_BLOCKED_CIDRS: options.blocked,
    });
    registerAppRouteRoutes({
      app,
      db: overviewDb,
      config,
      origin: config.PUBLIC_ORIGIN,
      clearSessionCookie() {},
      protection: unusedProtection,
      mailer: null,
      authenticateRequest: async () => ({
        user: {
          id: crypto.randomUUID(),
          username: "admin",
          email: "test@example.test",
          displayName: "Admin",
          status: "ACTIVE",
          activatedAt: new Date(),
          emailVerifiedAt: null,
          mfaRecoveryRequired: false,
          kind: "PERSON",
          deviceApprovalSignIn: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          nasTier: null,
          nasAccessUpdatedAt: null,
          showRecentApps: true,
          connectChainCreatedAt: null,
          workspaceTabs: [],
          consoleTabs: [],
        },
        roles: ["admin"],
        sessionId: crypto.randomUUID(),
        method: "PASSKEY",
        verifiedAt: new Date(),
        recoveryRequired: false,
        via: "cookie",
      }),
    });
    const response = await app.request("/api/v1/admin/app-routes");
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.allowAnyUpstream, enabled);
    assert.equal("upstreamPolicyChanged" in result, false, "publishing is gone");
    assert.equal(result.sync.generation, 4);
    assert.equal(result.configured, false, "no gateway settings supplied");
    assert.deepEqual(result.networks, []);
    const register = (cidr: string) =>
      app.request("/api/v1/admin/app-routes/networks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cidr, label: "Test approval" }),
      });
    for (const cidr of ["140.116.0.0/16", "2001:4860::/32"]) {
      const response = await register(cidr);
      assert.equal(response.status, 200, cidr);
    }
    for (const cidr of [
      "127.0.0.0/8",
      "fd20:ce::254/128",
      "10.43.0.1/32",
      "10.20.50.1/32",
      "10.20.50.100/32",
      "10.20.50.101/32",
      "10.20.50.102/32",
    ]) {
      const response = await register(cidr);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, "network_blocked");
    }
    assert.equal((await register("140.116.1.0/16")).status, 400);
  }
});
