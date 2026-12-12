import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  auditActionLabel,
  auditOutcome,
  auditTargetLabel,
  isKnownAuditAction,
} from "../src/lib/audit-labels";
import {
  auditFiltersFor,
  auditHref,
  auditQueryDefaults,
  normalizeAuditQuery,
} from "../src/features/operations/audit/query";

const apiSource = join(import.meta.dir, "../../api/src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "generated") return [];
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

test("every audit action the API writes has its own zh-Hant words", () => {
  const keys = new Set<string>();
  for (const path of files(apiSource)) {
    const source = readFileSync(path, "utf8");
    if (!/auditEvent|audit\(/.test(source)) continue;
    for (const match of source.matchAll(/"([a-z_]+(?:\.[a-z_-]+)+)"/g)) keys.add(match[1]!);
  }
  // Built from parts at runtime (auth.${provider}, application.sso.${operation}, github.*).
  for (const key of [
    "auth.github",
    "auth.discord",
    "application.sso.save",
    "application.sso.rotate",
    "application.sso.revoke",
    "github.member.add",
    "github.team.remove",
  ])
    keys.add(key);
  const areas =
    /^(auth|user|passkey|identity|mfa|admin|session|access_token|api_token|application|app_route|proxy_route_draft|gateway|operator|nas|inventory|github|dashboard)\./;
  const actions = [...keys].filter((key) => areas.test(key));
  expect(actions.length).toBeGreaterThan(60);
  expect(actions.filter((key) => !isKnownAuditAction(key))).toEqual([]);
});

test("unknown keys, targets and outcomes fall back to words, never the raw key", () => {
  expect(auditActionLabel("app_route.teleport")).toBe("自架服務 · 其他操作");
  expect(auditActionLabel("app_route.ingress.remove")).toBe("自架服務 · 移除");
  expect(auditActionLabel("quantum.thing")).toBe("其他操作");
  expect(auditActionLabel("quantum.create")).toBe("建立（其他項目）");
  expect(auditTargetLabel("widget")).toBe("其他項目");
  expect(auditOutcome("weird_outcome")).toEqual({ label: "其他結果", tone: "neutral" });
  expect(auditOutcome("failure").tone).toBe("bad");
});

test("audit filters: unknown URL values are dropped, ranges become API times", () => {
  const query = normalizeAuditQuery({
    ...auditQueryDefaults,
    actor: "not-an-id",
    action: "auth",
    type: "nope",
    range: "7d",
    from: "2026-12-01",
  });
  expect(query).toEqual({ ...auditQueryDefaults, action: "auth", range: "7d" });
  const now = Date.UTC(2026, 11, 2, 10, 30);
  expect(auditFiltersFor(query, now)).toEqual({
    action: "auth",
    from: new Date(Date.UTC(2026, 10, 25, 10)).toISOString(),
  });
  const custom = auditFiltersFor({
    ...auditQueryDefaults,
    range: "custom",
    from: "2026-12-01",
    to: "2026-12-01",
  });
  expect(Date.parse(custom.to!) - Date.parse(custom.from!)).toBe(86_400_000);
  expect(auditHref({ subject: "abc", action: "" })).toBe("/admin/audit?subject=abc");
});
