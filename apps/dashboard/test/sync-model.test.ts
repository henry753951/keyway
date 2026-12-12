import { expect, test } from "bun:test";
import type { SyncJob, SyncOverview } from "../src/api/contract";
import type { GithubPerson } from "../src/features/operations/client";
import {
  describePerson,
  inGroup,
  overallHealth,
  parseSyncTab,
  relativeTime,
  sourceHealth,
} from "../src/features/operations/sync/model";

const now = Date.parse("2026-11-27T06:00:00.000Z");
const minutes = (value: number) => new Date(now + value * 60_000).toISOString();
const source = (extra: Partial<SyncOverview["sources"][number]> = {}) => ({
  provider: "github" as const,
  target: "example-org",
  configured: true,
  mode: "membership" as const,
  observedAt: minutes(-3),
  nextAttemptAt: minutes(12),
  snapshot: null,
  ...extra,
});
const job = (status: SyncJob["status"], errorCode: string | null = null): SyncJob => ({
  id: "00000000-0000-4000-8000-000000000001",
  provider: "github",
  target: "example-org",
  status,
  updatedAt: minutes(-1),
  summary: null,
  errorCode,
});

test("a source says whether it is healthy and when it syncs", () => {
  // ICU versions differ on the space before 分鐘; compare without spaces.
  const healthy = sourceHealth(source(), [job("succeeded")], 15, now);
  expect({ ...healthy, timing: healthy.timing.map((part) => part.replaceAll(" ", "")) }).toEqual({
    label: "正常",
    tone: "good",
    problem: null,
    timing: ["3分鐘前更新", "下次12分鐘後"],
  });
  const failed = sourceHealth(source(), [job("failed", "authentication_failed")], 15, now);
  expect([failed.label, failed.tone]).toEqual(["同步失敗", "bad"]);
  expect(failed.problem).toContain("憑證");
  expect(sourceHealth(source(), [job("queued", "rate_limited")], 15, now).label).toBe("稍後重試");
  expect(sourceHealth(source(), [job("running")], 15, now).label).toBe("同步中");
  expect(sourceHealth(source({ configured: false }), [], 15, now).label).toBe("尚未設定");
  expect(sourceHealth(source(), [], 0, now).timing).toContain("只在手動更新時同步");
});

test("relative times read naturally and fall back to a date", () => {
  expect(relativeTime(minutes(0), now)).toBe("剛剛");
  expect(relativeTime(minutes(-120), now).replaceAll(" ", "")).toBe("2小時前");
  expect(relativeTime(minutes(-3 * 24 * 60), now)).not.toContain("前");
});

const person = (status: GithubPerson["status"], extra: Partial<GithubPerson> = {}) => ({
  githubId: "1",
  login: "octo",
  profileUrl: "https://github.com/octo",
  account: null,
  status,
  teams: [],
  since: "2026-11-25T02:00:00.000Z",
  expiresAt: "2026-12-02T02:00:00.000Z",
  ...extra,
});

test("each GitHub status says what happens next", () => {
  expect(describePerson(person("invited"), "membership")).toEqual({
    label: "已邀請",
    tone: "pending",
    detail: "11/25 寄出 · 12/2 到期",
  });
  expect(describePerson(person("review"), "membership").tone).toBe("bad");
  expect(describePerson(person("waiting"), "inventory").label).toBe("未加入組織");
  expect(describePerson(person("member", { teams: ["administrator"] }), "membership").detail).toBe(
    "administrator",
  );
  expect(inGroup(person("expired"), "attention")).toBe(true);
  expect(inGroup(person("unmanaged"), "member")).toBe(true);
  expect(inGroup(person("outside"), "member")).toBe(true);
  expect(inGroup(person("removed"), "member")).toBe(false);
});

test("the page sums up in one line: all well, or the source that needs a look", () => {
  const ok = overallHealth(
    { intervalMinutes: 15, sources: [source()], jobs: [job("succeeded")] },
    now,
  );
  expect([ok.label, ok.tone, ok.when?.replaceAll(" ", "")]).toEqual([
    "全部正常",
    "good",
    "3分鐘前",
  ]);
  const failed = overallHealth(
    {
      intervalMinutes: 15,
      sources: [source()],
      jobs: [job("failed", "authentication_failed")],
    },
    now,
  );
  expect([failed.label, failed.tone]).toEqual(["GitHub 同步失敗", "bad"]);
  expect(
    overallHealth({ intervalMinutes: 15, sources: [source({ configured: false })], jobs: [] }, now)
      .label,
  ).toBe("尚未設定同步來源");
});

test("the tab comes from ?tab= and defaults to GitHub", () => {
  expect(parseSyncTab("")).toBe("github");
  expect(parseSyncTab("?tab=log")).toBe("log");
  expect(parseSyncTab("?tab=log&x=1")).toBe("log");
  expect(parseSyncTab("?tab=nope")).toBe("github");
});
