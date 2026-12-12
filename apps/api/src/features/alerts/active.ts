import type { Db } from "../../lib/db.ts";

/**
 * Alert groups still firing, for 管理總覽's 需要處理. They come from the alert state Portal keeps
 * for every warning and critical alert (receive.ts), not from notifications: warnings never
 * notify, and an administrator without 「IT／基礎設施人員」 gets no alert notifications, yet both
 * should see what is firing (2026-12-09).
 */
export type ActiveAlert = {
  /** The alert group (Alertmanager's groupKey, hashed). */
  id: string;
  severity: "critical" | "warning";
  /** The group's first alert, most severe first; `count` says how many it holds. */
  title: string;
  summary: string;
  count: number;
  /** When the earliest firing alert in the group started. */
  since: string;
};

export type AlertState = {
  groupId: string;
  severity: string;
  title: string;
  summary: string;
  startsAt: Date;
};

const rank = (severity: string) => (severity === "critical" ? 2 : 1);

/** Firing alerts grouped by their group, most severe group first, then the oldest. */
export function activeAlertGroups(firing: readonly AlertState[]): ActiveAlert[] {
  const groups = new Map<string, AlertState[]>();
  for (const alert of firing)
    groups.set(alert.groupId, [...(groups.get(alert.groupId) ?? []), alert]);
  return [...groups.entries()]
    .map(([id, alerts]) => {
      const ordered = [...alerts].sort(
        (a, b) =>
          rank(b.severity) - rank(a.severity) || a.startsAt.getTime() - b.startsAt.getTime(),
      );
      const first = ordered[0]!;
      const since = Math.min(...alerts.map((alert) => alert.startsAt.getTime()));
      return {
        id,
        severity: first.severity === "critical" ? ("critical" as const) : ("warning" as const),
        title: first.title,
        summary: first.summary,
        count: alerts.length,
        since: new Date(since).toISOString(),
      };
    })
    .sort(
      (a, b) => rank(b.severity) - rank(a.severity) || Date.parse(a.since) - Date.parse(b.since),
    );
}

export async function listActiveAlerts(db: Pick<Db, "systemAlert">): Promise<ActiveAlert[]> {
  const firing = await db.systemAlert.findMany({
    where: { status: "FIRING" },
    select: { groupId: true, severity: true, title: true, summary: true, startsAt: true },
  });
  return activeAlertGroups(firing);
}
