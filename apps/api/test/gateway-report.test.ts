import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import { gatewayEnv } from "./gateway-env.ts";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { notificationFakes } from "./notification-fakes.ts";

type Row = {
  agentId: string;
  lastSeenAt: Date;
  appliedVersion: number | null;
  lastError: string | null;
  certificateNotAfter: Date | null;
};
const token = "test-only-agent-token".padEnd(40, "x");
const payload = {
  agentId: "current",
  appliedVersion: 1,
  error: null,
  certificateNotAfter: null,
};
const row = (agentId: string, lastSeenAt: Date): Row => ({
  agentId,
  lastSeenAt,
  appliedVersion: 1,
  lastError: "old error",
  certificateNotAfter: null,
});

function harness(rows: Map<string, Row>, beforeDelete?: (cutoff: Date) => Promise<void>) {
  const calls: string[] = [];
  const alerts = notificationFakes();
  const reports = {
    async findUnique({ where }: { where: { agentId: string } }) {
      return rows.get(where.agentId) ?? null;
    },
    async upsert({
      where,
      create,
      update,
    }: {
      where: { agentId: string };
      create: Row;
      update: Omit<Row, "agentId">;
    }) {
      calls.push("upsert");
      const existing = rows.get(where.agentId);
      const saved = existing ? { ...existing, ...update } : create;
      rows.set(where.agentId, saved);
      return saved;
    },
    async deleteMany({ where }: { where: { agentId: { not: string }; lastSeenAt: { lt: Date } } }) {
      calls.push("deleteMany");
      assert.deepEqual(Object.keys(where).sort(), ["agentId", "lastSeenAt"]);
      assert.deepEqual(Object.keys(where.lastSeenAt), ["lt"]);
      assert.equal(where.agentId.not, payload.agentId);
      const current = rows.get(payload.agentId)!;
      assert.equal(current.lastSeenAt.getTime() - where.lastSeenAt.lt.getTime(), 60 * 60 * 1000);
      await beforeDelete?.(where.lastSeenAt.lt);
      let count = 0;
      for (const [id, report] of rows) {
        if (id !== where.agentId.not && report.lastSeenAt < where.lastSeenAt.lt) {
          rows.delete(id);
          count++;
        }
      }
      return { count };
    },
  };
  const app = new OpenAPIHono();
  app.onError((_error, c) => c.json({ error: "test_database_failure" }, 500));
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    ...gatewayEnv,
    GATEWAY_AGENT_TOKEN: token,
  });
  registerAppRouteRoutes({
    app,
    config,
    db: {
      gatewayAgentReport: reports,
      user: {
        async findMany() {
          return [{ id: "11111111-1111-4111-8111-111111111111" }];
        },
      },
      ...alerts.models,
    } as unknown as Db,
    origin: config.PUBLIC_ORIGIN,
    authenticateRequest: async () => null,
    clearSessionCookie() {},
    protection: unusedProtection,
    mailer: null,
  });
  const report = (body: unknown = payload, bearer = token) =>
    app.request("/api/v1/gateway-agent/report", {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { report, reports, calls, alerts: alerts.notifications };
}

test("authenticated heartbeat removes only reports strictly older than the 24-hour retention cutoff", async () => {
  const rows = new Map<string, Row>();
  const h = harness(rows, async (cutoff) => {
    rows.set("stale", row("stale", new Date(cutoff.getTime() - 1)));
    rows.set("boundary", row("boundary", cutoff));
    rows.set("recent-error", row("recent-error", new Date(cutoff.getTime() + 1)));
    rows.set("offline-replica", row("offline-replica", new Date(Date.now() - 15 * 60 * 1000)));
    rows.set("future", row("future", new Date(Date.now() + 60_000)));
  });
  const response = await h.report();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(h.calls, ["upsert", "deleteMany"]);
  assert.deepEqual([...rows.keys()].sort(), [
    "boundary",
    "current",
    "future",
    "offline-replica",
    "recent-error",
  ]);
  assert.equal(rows.get("current")!.lastError, null);
  assert.equal(rows.get("recent-error")!.lastError, "old error", "cleanup is based only on age");
});

test("a heartbeat refreshed between cleanup starting and its predicate evaluation is retained", async () => {
  const rows = new Map([["recovering", row("recovering", new Date(0))]]);
  const h = harness(rows, async () => {
    const refreshed = row("recovering", new Date());
    await h.reports.upsert({
      where: { agentId: refreshed.agentId },
      create: refreshed,
      update: refreshed,
    });
  });
  assert.equal((await h.report()).status, 200);
  assert.ok(rows.has("recovering"));
  assert.ok(rows.has("current"));
});

test("a late heartbeat recreates a report removed before the heartbeat upsert", async () => {
  const rows = new Map([["recovering", row("recovering", new Date(0))]]);
  const h = harness(rows);
  assert.equal((await h.report()).status, 200);
  assert.equal(rows.has("recovering"), false);
  const refreshed = row("recovering", new Date());
  await h.reports.upsert({
    where: { agentId: refreshed.agentId },
    create: refreshed,
    update: refreshed,
  });
  assert.ok(rows.has("recovering"));
  assert.ok(rows.has("current"));
});

test("unauthorized and invalid heartbeats cannot update or prune reports", async () => {
  const rows = new Map([["stale", row("stale", new Date(0))]]);
  const h = harness(rows);
  assert.equal((await h.report(payload, "wrong")).status, 401);
  assert.equal((await h.report({ ...payload, agentId: "" })).status, 400);
  assert.deepEqual(h.calls, []);
  assert.ok(rows.has("stale"));
});

test("a failed heartbeat write never starts cleanup", async () => {
  const rows = new Map([["stale", row("stale", new Date(0))]]);
  const h = harness(rows);
  h.reports.upsert = async () => {
    throw new Error("test-only database outage");
  };
  const response = await h.report();
  assert.equal(response.status, 500);
  assert.deepEqual(h.calls, []);
  assert.ok(rows.has("stale"));
});

test("unhealthy or not-yet-applied heartbeats retain old diagnostics and never start cleanup", async () => {
  for (const patch of [{ error: "api: unreachable" }, { appliedVersion: null }]) {
    const rows = new Map([["last-offline", row("last-offline", new Date(0))]]);
    const h = harness(rows);
    assert.equal((await h.report({ ...payload, ...patch })).status, 200);
    assert.deepEqual(h.calls, ["upsert"]);
    assert.ok(rows.has("last-offline"));
    assert.ok(rows.has("current"));
  }
});

test("an agent failing two heartbeats in a row alerts administrators once a day", async () => {
  const rows = new Map<string, Row>();
  const h = harness(rows);
  const failing = { ...payload, error: "traefik: configuration refused" };
  assert.equal((await h.report(failing)).status, 200);
  assert.equal(h.alerts.length, 0, "a single failing heartbeat is not an alert");
  assert.equal((await h.report(failing)).status, 200);
  assert.equal((await h.report(failing)).status, 200);
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0]!.topic, "system.gateway_agent_unhealthy");
});

test("a heartbeat records the agent's release", async () => {
  const rows = new Map<string, Row>();
  const h = harness(rows);
  const said = { ...payload, agentVersion: "v1.0.0" };
  assert.equal((await h.report(said)).status, 200);
  assert.equal((rows.get("current") as Row & { agentVersion?: string }).agentVersion, "v1.0.0");
  assert.equal((await h.report({ ...payload, agentVersion: "v 1" })).status, 400);
});
