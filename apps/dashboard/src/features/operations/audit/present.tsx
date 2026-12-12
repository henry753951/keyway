import type { AuditEvent } from "@/api/contract";
import { StatusBadge } from "@/components/status-badge";
import {
  auditActionLabel,
  auditAreaLabel,
  auditOutcome,
  auditTargetLabel,
} from "@/lib/audit-labels";

/** The console page a target opens, when there is one. */
export function auditTargetHref(event: Pick<AuditEvent, "targetType" | "targetId">): string | null {
  const id = event.targetId;
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  if (event.targetType === "user") return `/admin/users/u/${id}`;
  if (event.targetType === "application") return `/admin/apps/a/${id}`;
  return null;
}

/** The target in words: its kind, and a short id to tell two apart. */
export function auditTargetText(event: Pick<AuditEvent, "targetType" | "targetId">): string {
  const kind = auditTargetLabel(event.targetType);
  return event.targetId ? `${kind} ${event.targetId.slice(0, 8)}` : kind;
}

export function ActionText({ action }: { action: string }) {
  return (
    <>
      <span className="block font-medium">{auditActionLabel(action)}</span>
      <span className="block text-[12px] text-muted-foreground">{auditAreaLabel(action)}</span>
    </>
  );
}

export function OutcomeBadge({ outcome }: { outcome: string }) {
  const { label, tone } = auditOutcome(outcome);
  return <StatusBadge label={label} tone={tone} />;
}

export const actorText = (event: Pick<AuditEvent, "actorId" | "actorName">) =>
  event.actorName ?? (event.actorId ? "已刪除的帳號" : "系統");
