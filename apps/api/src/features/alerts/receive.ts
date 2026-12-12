import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

import { adminRecipients, notify } from "../notifications/notify.ts";
import { describeAlert } from "./copy.ts";
import { LISTED_ALERTS, systemAlert, systemAlertData, type SystemAlertData } from "./topic.ts";
import { severityOf, type Alert, type Severity, type Webhook } from "./webhook.ts";

/**
 * Alertmanager webhook → alert state and 系統告警 notifications (2026-12-09 decisions).
 *
 * Every warning and critical alert is remembered by fingerprint with the start time it fired at,
 * its group and its text: 管理總覽's 需要處理 lists the firing ones from that state. Only a
 * critical alert that starts firing notifies, and only administrators (adminRecipients). When the
 * alerts of such a notification resolve, that notification is updated in place (已恢復, the
 * resolve time) instead of a second one being sent. Alertmanager repeats a group every
 * `repeat_interval` and retries failed sends; repeats change nothing and notify nobody. The state
 * change and the notifications commit together.
 */

type Tx = Prisma.TransactionClient;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const DAY = 86_400_000;

/** Records the alert's state; true when this is a transition (firing, or resolving). */
async function transition(tx: Tx, alert: Alert, groupId: string): Promise<boolean> {
  const startsAt = new Date(alert.startsAt);
  const alertname = alert.labels.alertname!.slice(0, 120);
  const fingerprint = alert.fingerprint;
  const copy = describeAlert(alert);
  const facts = {
    alertname,
    groupId,
    severity: severityOf(alert)!,
    title: copy.title.slice(0, 200),
    summary: copy.summary.slice(0, 600),
  };
  if (alert.status === "firing") {
    // Only a newer start re-fires: a late retry of an older firing never undoes a resolve.
    const refired = await tx.systemAlert.updateMany({
      where: { fingerprint, startsAt: { lt: startsAt } },
      data: { status: "FIRING", startsAt, endsAt: null, ...facts },
    });
    if (refired.count) return true;
    const created = await tx.systemAlert.createMany({
      data: [{ fingerprint, status: "FIRING", startsAt, ...facts }],
      skipDuplicates: true,
    });
    return created.count > 0;
  }
  const endsAt = alert.endsAt && Date.parse(alert.endsAt) > 0 ? new Date(alert.endsAt) : new Date();
  const resolved = await tx.systemAlert.updateMany({
    where: { fingerprint, status: "FIRING", startsAt },
    data: { status: "RESOLVED", endsAt },
  });
  if (resolved.count) return true;
  // Never seen firing (or already resolved): remember it so a stale firing retry stays quiet.
  await tx.systemAlert.createMany({
    data: [{ fingerprint, status: "RESOLVED", startsAt, endsAt, ...facts }],
    skipDuplicates: true,
  });
  return false;
}

const rank: Record<Severity, number> = { warning: 1, critical: 2 };

export function notificationData(alerts: Alert[], truncated: number): SystemAlertData {
  // Most severe first, then oldest, so the title names what matters most.
  const ordered = [...alerts].sort(
    (a, b) =>
      rank[severityOf(b)!] - rank[severityOf(a)!] ||
      Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );
  return {
    status: "firing",
    severity: severityOf(ordered[0]!)!,
    count: ordered.length + truncated,
    alerts: ordered.slice(0, LISTED_ALERTS).map((alert) => ({
      ...describeAlert(alert),
      startsAt: alert.startsAt,
      endsAt: null,
      fingerprint: alert.fingerprint,
    })),
    fingerprints: ordered.map((alert) => alert.fingerprint),
    resolvedAt: null,
  };
}

/**
 * A firing notification once some of its alerts resolved: each resolved listed alert gets its
 * end; once every alert it named has resolved, it becomes 已恢復 with the last end as its time.
 * Null when nothing changes (or it names no fingerprints: rows from before 2026-12-09).
 */
export function resolvedData(
  data: SystemAlertData,
  states: ReadonlyMap<string, { status: "FIRING" | "RESOLVED"; endsAt: Date | null }>,
): SystemAlertData | null {
  if (data.status !== "firing" || !data.fingerprints?.length) return null;
  const ended = (fingerprint: string | undefined) => {
    const state = fingerprint ? states.get(fingerprint) : undefined;
    return state?.status === "RESOLVED" ? (state.endsAt ?? new Date(0)).toISOString() : null;
  };
  let changed = false;
  const alerts = data.alerts.map((alert) => {
    const end = alert.endsAt ?? ended(alert.fingerprint);
    if (end !== alert.endsAt) changed = true;
    return { ...alert, endsAt: end };
  });
  const ends = data.fingerprints.map(ended);
  if (ends.every((end) => end !== null)) {
    const resolvedAt = ends.reduce((last, end) => (end! > last! ? end : last), ends[0]!)!;
    return { ...data, alerts, status: "resolved", resolvedAt };
  }
  return changed ? { ...data, alerts } : null;
}

/** Updates the group's firing notifications whose alerts resolved; returns how many changed. */
async function resolveInPlace(tx: Tx, group: string, now: Date): Promise<number> {
  const rows = await tx.notification.findMany({
    where: {
      topic: systemAlert.key,
      subjectType: "alert_group",
      subjectId: group,
      createdAt: { gte: new Date(now.getTime() - 30 * DAY) },
    },
    select: { id: true, recipientId: true, data: true },
  });
  const parsed = rows.flatMap((row) => {
    const data = systemAlertData.safeParse(row.data);
    return data.success && data.data.status === "firing" ? [{ ...row, data: data.data }] : [];
  });
  if (!parsed.length) return 0;
  const fingerprints = [...new Set(parsed.flatMap((row) => row.data.fingerprints ?? []))];
  const states = new Map(
    (
      await tx.systemAlert.findMany({
        where: { fingerprint: { in: fingerprints } },
        select: { fingerprint: true, status: true, endsAt: true },
      })
    ).map((state) => [state.fingerprint, state]),
  );
  const told = new Set<string>();
  for (const row of parsed) {
    const next = resolvedData(row.data, states);
    if (!next) continue;
    await tx.notification.update({
      where: { id: row.id },
      data: { data: next as Prisma.InputJsonValue },
    });
    told.add(row.recipientId);
  }
  return told.size;
}

export type ReceiveResult = { received: number; ignored: number; notified: number };

export async function receiveAlerts(db: Pick<Db, "$transaction">, payload: Webhook) {
  const relevant = payload.alerts.filter((alert) => severityOf(alert) !== null);
  const result: ReceiveResult = {
    received: payload.alerts.length,
    ignored: payload.alerts.length - relevant.length,
    notified: 0,
  };
  if (!relevant.length) return result;
  // The group (Alertmanager's groupKey) is the notification's subject and push tag.
  const group = sha(payload.groupKey).slice(0, 32);
  result.notified = await db.$transaction(
    async (tx) => {
      const firing: Alert[] = [];
      let resolved = false;
      // One lock order for every request, so concurrent deliveries cannot deadlock.
      const ordered = [...relevant].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
      for (const alert of ordered) {
        if (!(await transition(tx, alert, group))) continue;
        if (alert.status === "resolved") resolved = true;
        // Warnings are only remembered (需要處理, Grafana); critical ones notify.
        else if (severityOf(alert) === "critical") firing.push(alert);
      }
      if (resolved) await resolveInPlace(tx, group, new Date());
      if (!firing.length) return 0;
      // Alerts Alertmanager left out of a firing group are counted, never deduplicated.
      const truncated = payload.status === "firing" ? payload.truncatedAlerts : 0;
      const transitions = firing
        .map((alert) => `${alert.fingerprint}@${alert.startsAt}`)
        .sort()
        .join(",");
      return notify(tx, systemAlert, {
        recipients: await adminRecipients(tx),
        subject: { type: "alert_group", id: group },
        data: notificationData(firing, truncated),
        dedupeKey: `alerts:firing:${sha(`${group}|${transitions}`)}`,
      });
    },
    { timeout: 15_000 },
  );
  return result;
}
