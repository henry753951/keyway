import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ConfigInvalidError, settle } from "../src/features/app-routes/config-compiler.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import {
  changedFields,
  mergePatch,
  parseSnapshot,
  revertTo,
  snapshotOfInput,
  type RouteSnapshot,
} from "../src/features/app-routes/route-snapshot.ts";

const base: RouteSnapshot = snapshotOfInput({
  name: "Notebook",
  hostnameLabel: "notebook",
  ingress: "WAN",
  upstream: { scheme: "http", host: "10.71.0.5", port: 8888, insecure: true },
  enabled: true,
  access: {
    mode: "SIGN_IN",
    externals: { enabled: false },
    members: { enabled: true, rolesOnly: true },
  },
  accessRoles: ["member", "admin", "member"],
  sourceAllowlist: [],
  listed: true,
  directoryRoles: [],
  category: "未分類",
  rules: [{ audience: "ANY", prefix: "/api", methods: ["POST", "GET"], mode: "TOKEN" }],
  tokenHeader: null,
});
const edit = (patch: Partial<RouteSnapshot>): RouteSnapshot => ({ ...base, ...patch });

test("snapshots normalize what does not change behavior", () => {
  assert.deepEqual(base.accessRoles, ["admin", "member"]);
  assert.deepEqual(base.rules[0]!.methods, ["GET", "POST"]);
  assert.equal(base.upstream?.insecure, false, "insecure only means something for https");
  assert.deepEqual(changedFields(base, base), []);
  assert.deepEqual(changedFields(base, edit({ enabled: false, name: "X" })), ["name", "enabled"]);
  assert.deepEqual(parseSnapshot(JSON.parse(JSON.stringify(base))), base);
  assert.equal(parseSnapshot({ v: 2 }), null);
  assert.equal(parseSnapshot({ v: 1 }), null);
});

test("a stale save merges when nobody else touched its fields", () => {
  // Someone renamed it since; this editor (on the older revision) turns it off.
  const current = edit({ name: "Renamed" });
  const merged = mergePatch(
    base,
    current,
    edit({ enabled: false }),
    ["name", "enabled"],
    new Set(["name"]),
  );
  assert.ok(merged.ok);
  assert.equal(merged.next.name, "Renamed", "the unchanged name it also sent is not a change");
  assert.equal(merged.next.enabled, false);
  assert.deepEqual(merged.changed, ["enabled"]);
});

test("a stale save that changes the same field conflicts, unless it sets the same value", () => {
  const current = edit({ name: "Renamed" });
  const conflict = mergePatch(base, current, edit({ name: "Mine" }), ["name"], new Set(["name"]));
  assert.deepEqual(conflict, { ok: false, conflictingFields: ["name"] });
  const agreed = mergePatch(base, current, edit({ name: "Renamed" }), ["name"], new Set(["name"]));
  assert.ok(agreed.ok);
  assert.deepEqual(agreed.changed, []);
  // Without the base revision every sent field counts, even one sent unchanged.
  const unknown = mergePatch(
    null,
    current,
    edit({ enabled: false }),
    ["name", "enabled"],
    new Set(["name"]),
  );
  assert.deepEqual(unknown, { ok: false, conflictingFields: ["name"] });
});

test("revert puts back only the fields changed since, and reports what it changed", () => {
  const current = edit({
    upstream: { ...base.upstream!, port: 9999 },
    rules: [],
    // Changed outside the route editor (no revision says so): left alone.
    category: "工具",
  });
  const { next, changed } = revertTo(base, current, new Set(["upstream", "rules"]));
  assert.equal(next.upstream?.port, 8888);
  assert.deepEqual(next.rules, base.rules);
  assert.equal(next.category, "工具");
  assert.deepEqual(changed, ["upstream", "rules"]);
  assert.deepEqual(revertTo(base, base, new Set(["upstream"])).changed, []);
});

const gatewayRoute = (host: string, upstream = "10.71.0.5"): GatewayConfig["routes"][number] => ({
  id: randomUUID(),
  host,
  ingress: "INTERNAL",
  enabled: true,
  upstream: { scheme: "http", host: upstream, port: 80, insecure: false },
  sourceAllowlist: [],
  tokenHeader: null,
  access: { mode: "SIGN_IN", members: true },
  rules: [],
});
const desired = (routes: GatewayConfig["routes"]) => ({
  suffix: "apps.example.test",
  networks: ["10.71.0.0/16"],
  allowAnyUpstream: false,
  routes,
});

test("compile: a broken untouched route is left out, a broken touched route refuses", () => {
  const good = gatewayRoute("good.apps.example.test");
  // An operator blocked this address after the route was saved.
  const stale = gatewayRoute("stale.apps.example.test", "10.71.0.9");
  const settled = settle(desired([good, stale]), "10.71.0.9/32", [good.id]);
  assert.deepEqual(
    settled.config.routes.map((route) => route.id),
    [good.id],
  );
  assert.deepEqual(settled.skipped, [{ routeId: stale.id, code: "blocked_target" }]);
  assert.throws(
    () => settle(desired([good, stale]), "10.71.0.9/32", [stale.id]),
    (error: unknown) =>
      error instanceof ConfigInvalidError &&
      error.problem === "blocked_target" &&
      error.routeId === stale.id,
  );
  // Gateway-wide problems refuse every change.
  assert.throws(
    () => settle({ ...desired([good]), networks: ["127.0.0.0/8"] }, undefined, []),
    (error: unknown) => error instanceof ConfigInvalidError && error.routeId === null,
  );
});
