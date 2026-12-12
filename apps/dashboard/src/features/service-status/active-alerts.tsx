import { CircleCheck } from "lucide-react";
import { Row, Section } from "@/ui/list";
import { formatDateTime } from "@/ui/lib/format";
import type { ActiveAlert } from "./client";
import { StateDot } from "./charts";

/** Alertmanager groups are already sorted by severity and start time by the server. */
export function ActiveAlerts({
  items,
  failed,
  retry,
}: {
  items?: readonly ActiveAlert[];
  failed: boolean;
  retry: () => void;
}) {
  if (failed)
    return (
      <Section caption="需要處理">
        <Row label="無法讀取系統告警" value="重試" onClick={retry} action />
      </Section>
    );
  if (!items) return null;
  if (items.length === 0)
    return (
      <p className="mb-5 flex items-center gap-2 text-[15px] text-muted-foreground">
        <CircleCheck aria-hidden className="size-4 shrink-0" />
        目前沒有待處理的告警。
      </p>
    );
  return (
    <Section caption="需要處理" className="mb-5">
      {items.map((alert) => {
        const critical = alert.severity === "critical";
        const tone = critical ? "bad" : "warn";
        return (
          <Row
            key={alert.id}
            leading={<StateDot tone={tone} className="mx-[3px]" />}
            label={alert.title}
            value={critical ? "嚴重" : "警告"}
            tone={tone}
            detail={`${formatDateTime(alert.since)} 起${alert.count > 1 ? ` · 共 ${alert.count} 項` : ""}${alert.summary ? ` · ${alert.summary}` : ""}`}
            detailLines={2}
          />
        );
      })}
    </Section>
  );
}
