import assert from "node:assert/strict";
import test from "node:test";
import { activeAlertGroups } from "../src/features/alerts/active.ts";
import { notificationData, resolvedData } from "../src/features/alerts/receive.ts";
import { describeAlert } from "../src/features/alerts/copy.ts";
import { systemAlert, type SystemAlertData } from "../src/features/alerts/topic.ts";
import { MAX_ALERTS, severityOf, webhookSchema } from "../src/features/alerts/webhook.ts";
import { catalog } from "../src/features/notifications/catalog.ts";
import { categories } from "../src/features/notifications/topics.ts";

const alert = (overrides: Record<string, unknown> = {}) => ({
  status: "firing",
  labels: {
    alertname: "ExampleBackupStale",
    severity: "critical",
    cronjob: "example-backup-hourly",
  },
  annotations: {
    title: "每小時備份超過 2 小時沒有成功",
    description: "example-backup-hourly 上次成功是 3 小時前。",
    hint: "查看最近的備份 Job 日誌。",
  },
  startsAt: "2026-12-02T01:00:00.000Z",
  endsAt: "0001-01-01T00:00:00Z",
  generatorURL: "http://prometheus/graph",
  fingerprint: "a1b2c3d4e5f60708",
  ...overrides,
});
const payload = (overrides: Record<string, unknown> = {}) => ({
  version: "4",
  groupKey: '{}:{alertname="ExampleBackupStale"}',
  truncatedAlerts: 0,
  status: "firing",
  receiver: "portal",
  groupLabels: { alertname: "ExampleBackupStale" },
  commonLabels: {},
  commonAnnotations: {},
  externalURL: "http://alertmanager:9093",
  alerts: [alert()],
  ...overrides,
});

test("webhook schema accepts Alertmanager v4 and refuses anything malformed or oversized", () => {
  assert.equal(webhookSchema.safeParse(payload()).success, true);
  // Unknown fields from a newer Alertmanager are dropped, not refused.
  assert.equal(webhookSchema.safeParse({ ...payload(), extra: 1 }).success, true);
  const refused = [
    payload({ version: "3" }),
    payload({ alerts: [] }),
    payload({ alerts: Array.from({ length: MAX_ALERTS + 1 }, () => alert()) }),
    payload({ alerts: [alert({ fingerprint: "../etc" })] }),
    payload({ alerts: [alert({ status: "pending" })] }),
    payload({ alerts: [alert({ startsAt: "yesterday" })] }),
    payload({ alerts: [alert({ labels: { severity: "critical" } })] }),
    payload({ alerts: [alert({ labels: { alertname: "X", "bad-name": "1" } })] }),
    payload({ alerts: [alert({ annotations: { title: "x".repeat(5000) } })] }),
    payload({
      alerts: [
        alert({
          labels: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`l${i}`, "v"])),
        }),
      ],
    }),
    payload({ groupKey: "" }),
    { ...payload(), alerts: undefined },
  ];
  for (const body of refused) assert.equal(webhookSchema.safeParse(body).success, false);
});

test("warning and critical alerts are remembered; only critical ones notify", () => {
  const parse = (severity?: string) =>
    webhookSchema.parse(
      payload({
        alerts: [alert({ labels: { alertname: "X", ...(severity ? { severity } : {}) } })],
      }),
    ).alerts[0]!;
  assert.equal(severityOf(parse("critical")), "critical");
  assert.equal(severityOf(parse("warning")), "warning");
  assert.equal(severityOf(parse("none")), null);
  assert.equal(severityOf(parse("info")), null);
  assert.equal(severityOf(parse()), null);
  const data = notificationData([parse("critical")], 3);
  assert.equal(data.count, 4);
  assert.deepEqual(data.fingerprints, ["a1b2c3d4e5f60708"]);
  assert.equal(data.alerts[0]!.fingerprint, "a1b2c3d4e5f60708");
});

test("alert copy: Example rules' own text, translated upstream rules, then a fallback", () => {
  const own = webhookSchema.parse(payload()).alerts[0]!;
  assert.deepEqual(describeAlert(own), {
    title: "每小時備份超過 2 小時沒有成功",
    summary: "example-backup-hourly 上次成功是 3 小時前。",
    hint: "查看最近的備份 Job 日誌。",
  });
  const crash = describeAlert({
    labels: {
      alertname: "KubePodCrashLooping",
      namespace: "example-production",
      pod: "portal-1",
      container: "api",
    },
    annotations: { description: "Pod is in waiting state (reason: CrashLoopBackOff)." },
  });
  assert.equal(crash.title, "example-production/portal-1 一直重新啟動");
  assert.match(crash.summary, /容器 api/);
  const unknown = describeAlert({
    labels: { alertname: "SomethingOdd", namespace: "coder", pod: "w-1" },
    annotations: { summary: "Something odd." },
  });
  assert.equal(unknown.title, "監控告警 SomethingOdd：coder/w-1");
  assert.equal(unknown.summary, "Something odd.");
  assert.ok(unknown.hint.length > 0);
  // Long or multi-line text is collapsed and clipped.
  const long = describeAlert({
    labels: { alertname: "X" },
    annotations: { title: `a\n${"長".repeat(300)}` },
  });
  assert.equal(long.title.length, 120);
  assert.ok(long.title.startsWith("a 長") && long.title.endsWith("…"));
});

const item = {
  title: "每小時備份超過 2 小時沒有成功",
  summary: "上次成功是 3 小時前。",
  hint: "查看備份 Job 日誌。",
  startsAt: "2026-12-02T01:00:00.000Z",
  endsAt: null,
};
// Intl puts a thin space between date and time; compare with plain spaces.
const render = (data: SystemAlertData) => {
  const text = systemAlert.render(systemAlert.data.parse(data), {
    actorName: null,
    timeZone: "Asia/Taipei",
  });
  return { title: text.title, body: text.body.replace(/\u2009/g, " ") };
};

test("系統告警 text: one alert, a group, and 已恢復", () => {
  const one = render({ status: "firing", severity: "critical", count: 1, alerts: [item] });
  assert.equal(one.title, "每小時備份超過 2 小時沒有成功");
  assert.equal(one.body, "嚴重：上次成功是 3 小時前。\n建議：查看備份 Job 日誌。\n12/2 09:00 起。");
  const warning = render({ status: "firing", severity: "warning", count: 1, alerts: [item] });
  assert.ok(!warning.body.startsWith("嚴重"));

  const group = render({
    status: "firing",
    severity: "warning",
    count: 7,
    alerts: [item, { ...item, title: "每日備份超過 26 小時沒有成功" }],
  });
  assert.equal(group.title, "每小時備份超過 2 小時沒有成功等 7 項");
  assert.match(group.body, /・每小時備份超過 2 小時沒有成功\n・每日備份超過 26 小時沒有成功/);
  assert.match(group.body, /另有 5 項未列出/);

  const resolved = render({
    status: "resolved",
    severity: "critical",
    count: 1,
    alerts: [{ ...item, endsAt: "2026-12-02T01:45:00.000Z" }],
  });
  assert.equal(resolved.title, "已恢復：每小時備份超過 2 小時沒有成功");
  assert.equal(resolved.body, "12/2 09:00 起的告警已解除，持續約 45 分鐘。");
  const resolvedGroup = render({
    status: "resolved",
    severity: "warning",
    count: 2,
    alerts: [item, { ...item, title: "B" }],
  });
  assert.equal(resolvedGroup.title, "已恢復：每小時備份超過 2 小時沒有成功等 2 項");
  assert.match(resolvedGroup.body, /^以下告警都已解除/);
});

test("critical notifications stay in the admin inbox", () => {
  assert.equal(catalog.get("alerts.system_alert"), systemAlert);
  assert.equal(categories[systemAlert.category].adminOnly, true);
  assert.deepEqual(systemAlert.fixedChannels, ["inbox"]);
});

test("需要處理: firing alerts by group, most severe group first", () => {
  const at = (iso: string) => new Date(iso);
  const active = activeAlertGroups([
    {
      groupId: "W",
      severity: "warning",
      title: "磁碟快滿",
      summary: "",
      startsAt: at("2026-12-07T01:00:00Z"),
    },
    {
      groupId: "C",
      severity: "warning",
      title: "舊的警告",
      summary: "",
      startsAt: at("2026-12-07T09:00:00Z"),
    },
    {
      groupId: "C",
      severity: "critical",
      title: "每小時備份超過 2 小時沒有成功",
      summary: "上次成功是 3 小時前。",
      startsAt: at("2026-12-08T10:00:00Z"),
    },
  ]);
  assert.deepEqual(
    active.map((item) => [item.id, item.severity, item.title, item.count, item.since]),
    [
      ["C", "critical", "每小時備份超過 2 小時沒有成功", 2, "2026-12-07T09:00:00.000Z"],
      ["W", "warning", "磁碟快滿", 1, "2026-12-07T01:00:00.000Z"],
    ],
    "warnings are listed too: they only stop notifying",
  );
});

test("resolve in place: listed alerts get their end; all resolved turns the row 已恢復", () => {
  const firing = systemAlert.data.parse({
    status: "firing",
    severity: "critical",
    count: 2,
    alerts: [
      { ...item, fingerprint: "a1" },
      { ...item, title: "B", fingerprint: "b2" },
    ],
    fingerprints: ["a1", "b2"],
    resolvedAt: null,
  }) as SystemAlertData;
  const end = new Date("2026-12-02T01:45:00.000Z");
  const half = resolvedData(
    firing,
    new Map([
      ["a1", { status: "RESOLVED" as const, endsAt: end }],
      ["b2", { status: "FIRING" as const, endsAt: null }],
    ]),
  )!;
  assert.equal(half.status, "firing", "still firing while one alert is");
  assert.equal(half.alerts[0]!.endsAt, end.toISOString());
  assert.equal(half.alerts[1]!.endsAt, null);
  const later = new Date("2026-12-02T02:30:00.000Z");
  const done = resolvedData(
    half,
    new Map([
      ["a1", { status: "RESOLVED" as const, endsAt: end }],
      ["b2", { status: "RESOLVED" as const, endsAt: later }],
    ]),
  )!;
  assert.equal(done.status, "resolved");
  assert.equal(done.resolvedAt, later.toISOString(), "the last end");
  assert.equal(render(done).title, "已恢復：每小時備份超過 2 小時沒有成功等 2 項");
  assert.equal(resolvedData(done, new Map()), null, "a resolved row stays as it is");
  const legacy = { ...firing, fingerprints: undefined };
  assert.equal(resolvedData(legacy, new Map()), null, "rows without fingerprints are left alone");
});
