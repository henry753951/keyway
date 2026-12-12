import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GatewaySync } from "../src/features/app-routes/client";
import { SaveFeedback } from "../src/features/app-routes/components/save-feedback";
import { forgetSave, recordEdit, recordSave } from "../src/features/app-routes/lib/route-saves";
import {
  latestTarget,
  receiptTarget,
  SYNC_GRACE_MS,
  syncStatus,
} from "../src/features/app-routes/lib/sync-status";
import { widening } from "../src/features/app-routes/lib/widening";
import { upstreamText } from "../src/features/app-routes/components/shared";

const now = Date.parse("2026-11-29T00:00:00Z");
const routeId = "00000000-0000-4000-8000-000000000001";
const agent = (patch: Partial<GatewaySync["agents"][number]> = {}) => ({
  agentId: "gw-a",
  online: true,
  appliedVersion: 7,
  accessGeneration: 40,
  lastSeenAt: new Date(now).toISOString(),
  lastError: null,
  routeErrors: [],
  agentVersion: null,
  ...patch,
});
const sync = (patch: Partial<GatewaySync> = {}): GatewaySync => ({
  cursor: "c",
  configVersion: 7,
  configAt: new Date(now - 60_000).toISOString(),
  generation: 40,
  agents: [agent()],
  notServed: [],
  ...patch,
});
const receipt = { revision: 3, configVersion: 7, generation: 40 };
const state = (value: GatewaySync, target = receiptTarget(receipt, now), at = now) =>
  syncStatus(value, target, routeId, at).state;

test("a change is in effect once every online gateway holds its version and generation", () => {
  expect(state(sync())).toBe("applied");
  // Behind on either plane: syncing for five seconds, then lagging with the gateway's name.
  for (const behind of [agent({ appliedVersion: 6 }), agent({ accessGeneration: 39 })]) {
    expect(state(sync({ agents: [behind] }))).toBe("syncing");
    const late = syncStatus(
      sync({ agents: [behind, agent({ agentId: "gw-b" })] }),
      receiptTarget(receipt, now),
      routeId,
      now + SYNC_GRACE_MS,
    );
    expect(late.state).toBe("lagging");
    expect(late.hint).toContain("gw-a");
  }
  // Offline gateways do not hold anything up; with none online there is nothing to know.
  expect(
    state(sync({ agents: [agent(), agent({ agentId: "old", online: false, appliedVersion: 1 })] })),
  ).toBe("applied");
  expect(state(sync({ agents: [agent({ online: false })] }))).toBe("offline");
  expect(state(sync({ agents: [] }))).toBe("offline");
});

test("routes a gateway cannot serve say so, whatever the versions", () => {
  const wan = syncStatus(
    sync({ agents: [agent({ routeErrors: [{ routeId, code: "wan_disabled" }] })] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(wan.state).toBe("unserved");
  expect(wan.label).toBe("這個閘道無法提供此自架服務");
  expect(wan.hint).toContain("WAN");
  expect(state(sync({ notServed: [{ routeId, code: "invalid_config" }] }))).toBe("unserved");
  const outside = syncStatus(
    sync({ notServed: [{ routeId, code: "network_not_approved" }] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(outside.state).toBe("unserved");
  expect(outside.label).toBe("目的地不在核准網段");
  expect(
    syncStatus(sync(), { configVersion: null, generation: null, since: now }, routeId, now).state,
  ).toBe("unconfigured");
});

test("an address target reads as one line", () => {
  expect(
    upstreamText({ upstream: { scheme: "http", host: "10.0.0.1", port: 80, insecure: false } }),
  ).toBe("http://10.0.0.1:80");
});

test("without a save only the configuration version counts", () => {
  // Access generations move with every sign-in; the route page does not flicker for them.
  const target = latestTarget(sync(), now);
  expect(target.generation).toBeNull();
  expect(state(sync({ agents: [agent({ accessGeneration: 1 })] }), target)).toBe("applied");
  expect(state(sync({ agents: [agent({ appliedVersion: 6 })] }), target)).toBe("lagging");
});

test("widening changes are named; narrowing ones are not", () => {
  const policy = (
    mode: "PUBLIC" | "SIGN_IN",
    members: boolean,
    rolesOnly: boolean,
    externals = false,
  ) => ({
    mode,
    members: { enabled: members, rolesOnly },
    externals: { enabled: externals },
  });
  const roles = policy("SIGN_IN", true, true);
  const base = {
    access: roles,
    ingress: "INTERNAL" as const,
    sourceAllowlist: ["203.0.113.0/24"],
    hostnameLabel: "notebook",
    rules: [{ prefix: "/api", methods: [], mode: "TOKEN" as const }],
  };
  expect(widening(base, base)).toEqual([]);
  const guests = { ...base, access: policy("SIGN_IN", true, true, true) };
  expect(widening(base, guests)).toEqual(["externals_added"]);
  expect(widening(guests, base)).toEqual([]);
  expect(widening(base, { ...base, access: policy("PUBLIC", true, true) })).toEqual(["public"]);
  expect(widening(base, { ...base, ingress: "WAN" })).toEqual(["wan"]);
  expect(widening(base, { ...base, access: policy("SIGN_IN", true, false) })).toEqual([
    "roles_removed",
  ]);
  const nobody = { ...base, access: policy("SIGN_IN", false, true) };
  expect(widening(nobody, base)).toEqual(["members_added"]);
  expect(widening(base, { ...base, sourceAllowlist: [] })).toEqual(["allowlist_removed"]);
  expect(widening(base, { ...base, sourceAllowlist: ["203.0.113.0/24", "8.8.8.8/32"] })).toEqual([
    "allowlist_widened",
  ]);
  expect(
    widening(base, { ...base, rules: [{ prefix: "/api", methods: [], mode: "PUBLIC" }] }),
  ).toEqual(["public_paths"]);
  expect(widening(base, { ...base, hostnameLabel: "nb" })).toEqual(["hostname"]);
  // Narrowing: to roles, to internal, adding an allowlist, fewer allowed networks or people.
  const open = {
    ...base,
    access: policy("SIGN_IN", true, false, true),
    ingress: "WAN" as const,
    sourceAllowlist: [],
  };
  expect(widening(open, { ...open, access: roles })).toEqual([]);
  expect(widening(open, { ...open, ingress: "INTERNAL" })).toEqual([]);
  expect(widening(open, { ...open, sourceAllowlist: ["203.0.113.0/24"] })).toEqual([]);
  expect(widening(base, { ...base, sourceAllowlist: [] }).includes("allowlist_widened")).toBe(
    false,
  );
});

const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
  forgetSave(routeId);
});
const route = { id: routeId, hostname: "notebook.apps.example.test" };

test("save feedback: 已生效 with a ten-second 復原, then it goes", () => {
  Date.now = () => now;
  recordEdit(routeId, receipt, 2);
  const fresh = renderToStaticMarkup(<SaveFeedback route={route} sync={sync()} />);
  expect(fresh).toContain("已儲存 · 已生效");
  expect(fresh).toContain("復原 (10)");
  Date.now = () => now + 7_200;
  // The ticker starts from the render time; the countdown follows Date.now on render.
  const later = renderToStaticMarkup(<SaveFeedback route={route} sync={sync()} />);
  expect(later).toContain("復原 (3)");
  Date.now = () => now + 10_500;
  expect(renderToStaticMarkup(<SaveFeedback route={route} sync={sync()} />)).toBe("");
  // A lagging gateway keeps the line (without 復原) until it catches up.
  const lagging = renderToStaticMarkup(
    <SaveFeedback route={route} sync={sync({ agents: [agent({ appliedVersion: 6 })] })} />,
  );
  expect(lagging).toContain("閘道尚未同步");
  expect(lagging).not.toContain("復原");
});

test("save feedback: nothing to undo when nothing changed, and an undo offers no undo", () => {
  Date.now = () => now;
  recordEdit(routeId, { ...receipt, revision: 2 }, 2);
  expect(renderToStaticMarkup(<SaveFeedback route={route} sync={sync()} />)).not.toContain("復原");
  recordSave({ routeId, receipt, label: "已復原", undo: null });
  const undone = renderToStaticMarkup(<SaveFeedback route={route} sync={sync()} />);
  expect(undone).toContain("已復原 · 已生效");
  expect(undone).not.toContain("復原 (");
});
