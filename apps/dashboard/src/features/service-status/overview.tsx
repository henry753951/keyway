import { NavigationRow } from "@/ui/list";

import { HistoryStrip, Sparkline, StateDot } from "./charts";
import type { ServiceSummary } from "./client";
import {
  latencyText,
  overallSummary,
  overallUptime,
  percent,
  seriesStats,
  stateLabel,
  stateTone,
} from "./model";

/** The page's first line: whether anything needs attention, and the month's availability. */
export function SummaryLine({
  services,
  className = "mb-5 text-[17px]",
}: {
  services: readonly ServiceSummary[];
  className?: string;
}) {
  const summary = overallSummary(services);
  const uptime = overallUptime(services);
  return (
    <p
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium ${className}`}
      aria-live="polite"
    >
      <StateDot tone={summary.tone} className="size-2.5" />
      <span className={summary.tone === "bad" ? "text-destructive" : undefined}>
        {summary.text}
      </span>
      {uptime !== null && (
        <span className="font-normal text-muted-foreground">
          <span aria-hidden>· </span>30 天可用率{" "}
          <span className="text-foreground tabular-nums">{percent(uptime)}</span>
        </span>
      )}
    </p>
  );
}

export function ServiceRow({
  service,
  historyEnd,
  stepSeconds,
  onOpen,
}: {
  service: ServiceSummary;
  historyEnd: string;
  stepSeconds: number;
  onOpen: (id: string) => void;
}) {
  const tone = stateTone[service.state];
  const trend = seriesStats(service.latencyTrend);
  return (
    <NavigationRow
      href={`/status?service=${encodeURIComponent(service.id)}`}
      onNavigate={() => onOpen(service.id)}
      leading={<StateDot tone={tone} className="mx-[3px]" />}
      title={
        <>
          {service.name}
          <span className="sr-only">
            ：{stateLabel[service.state]}
            {trend && `，24 小時平均回應時間 ${latencyText(Math.round(trend.mean))}`}
          </span>
        </>
      }
      subtitle={
        <HistoryStrip
          history={service.history}
          end={historyEnd}
          stepSeconds={stepSeconds}
          className="mt-1 h-4"
        />
      }
      trailing={
        <span className="flex shrink-0 items-center gap-2.5">
          <Sparkline values={service.latencyTrend} className="hidden w-16 sm:block" />
          <span className="w-12 text-right text-[13px] text-muted-foreground tabular-nums">
            {service.state !== "up" ? (
              <span className={service.state === "down" ? "text-destructive" : undefined}>
                {service.state === "down" ? "中斷" : "未知"}
              </span>
            ) : (
              latencyText(service.latencyMs)
            )}
          </span>
          <span
            className="w-16 text-right text-[15px] font-medium tabular-nums"
            aria-label={`30 天可用率 ${percent(service.uptime.month)}`}
          >
            {percent(service.uptime.month)}
          </span>
        </span>
      }
    />
  );
}
