import { PageHeader } from "@/components/page-layout";
import { SectionLayout } from "@/components/section-layout";
import { ChevronsUpDown, ShieldCheck, Timer } from "lucide-react";
import { useState } from "react";
import { Segmented } from "@/ui/segmented";
import { Section, Row } from "@/ui/list";
import { PageState } from "@/ui/page-layout";
import { ListSkeleton, StatSkeleton } from "@/ui/skeleton";

import { TabCount } from "@/ui/resource-tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/ui/dropdown-menu";

import { useQuery } from "@tanstack/react-query";
import { formatShortDate } from "@/ui/lib/format";
import { cn } from "@/ui/lib/utils";
import { HistoryStrip, LineChart, StateDot, useScrub } from "./charts";
import { loadServiceDetail, ranges, type Range, type ServiceDetail } from "./client";
import { IncidentList, IncidentSummary } from "./incidents-view";
import { PhaseBar } from "./phase-bar";
import { serviceTabs, viewPath, type ServiceTab } from "./view-path";
import {
  certificate,
  chartCeiling,
  latencyText,
  percent,
  rangeLabel,
  rangeStart,
  seriesStats,
  slotWindow,
  stateLabel,
  stateTone,
  windowText,
} from "./model";

const REFRESH_MS = 60_000;

type Measure = "server" | "total";
const measureLabel: Record<Measure, string> = { server: "回應時間", total: "總時間" };
const measureOptions = [
  { value: "server", label: "回應時間" },
  { value: "total", label: "總時間" },
] as const satisfies readonly { value: Measure; label: string }[];

/** Why 回應時間 is the headline and the probe's total looks slower than a browser feels. */
const latencyInfo =
  "伺服器處理與傳回內容的時間。每次檢測都重新查詢 DNS 並建立 TLS 連線，所以總時間較長。瀏覽器會重用連線，感受接近回應時間。";
const rangeOptions = ranges.map((value) => ({ value, label: rangeLabel[value] }));

/**
 * /status?service=<id>: one service's header and tabs (概覽 · 回應時間 · 中斷紀錄), which stay
 * mounted while a tab or the period changes below them. The period is shared by the tabs.
 */
export function ServiceView({
  id,
  viewer,
  onBack,
  range,
  tab = "overview",
  onRange,
  onTab,
}: {
  id: string;
  viewer: string;
  onBack: () => void;
  range: Range;
  tab?: ServiceTab;
  onRange: (range: Range) => void;
  onTab: (tab: ServiceTab) => void;
}) {
  const resource = useQuery({
    queryKey: ["status", "monitoring", viewer, id, range],
    queryFn: ({ signal }) => loadServiceDetail(id, range, signal),
    refetchInterval: REFRESH_MS,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    placeholderData: (previous) => (previous?.id === id ? previous : undefined),
  });
  const service = resource.isError ? null : resource.data;
  const name = service?.name ?? "服務";
  const crumbs = [
    { label: "服務狀態", href: "/status", onNavigate: onBack },
    { label: name, href: viewPath({ id, range, tab: "overview" }) },
  ];
  if (!service)
    return (
      <>
        <PageHeader breadcrumbs={crumbs} title={name} />
        <PageState
          status={resource.status === "error" ? "error" : "loading"}
          message={resource.isError ? "暫時無法讀取服務明細。" : undefined}
          onRetry={() => void resource.refetch()}
          skeleton={
            <div className="grid gap-6">
              <StatSkeleton count={2} className="sm:grid-cols-2" />
              <ListSkeleton variant="value" rows={3} />
            </div>
          }
        />
      </>
    );
  const tone = stateTone[service.state];
  // The previous period's data is shown until this one loads.
  const stale = service.range !== range;
  return (
    <>
      <SectionLayout
        label={`${service.name} 的頁面`}
        value={tab}
        onSelect={onTab}
        crumbs={crumbs}
        pages={serviceTabs.map((item) => ({
          ...item,
          href: viewPath({ id, range, tab: item.value }),
          badge:
            item.value === "incidents" ? <TabCount value={service.incidents.length} /> : undefined,
        }))}
        title={name}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            breadcrumbs={crumbs}
            title={service.name}
            refreshing={resource.isFetching}
            status={
              <span className="inline-flex items-center gap-2 text-[14px]">
                <StateDot tone={tone} className="size-2.5" />
                <span className={cn("font-medium", tone === "bad" && "text-destructive")}>
                  {stateLabel[service.state]}
                </span>
                {service.lastChangeAt && (
                  <span className="text-[13px] text-muted-foreground">
                    自 {formatShortDate(service.lastChangeAt)}
                  </span>
                )}
              </span>
            }
          />
        }
      >
        {tab === "incidents" ? (
          <section aria-label="中斷紀錄">
            <IncidentSummary
              incidents={service.incidents}
              stepSeconds={service.incidentStepSeconds}
            />
            <IncidentList incidents={service.incidents} />
          </section>
        ) : (
          <>
            <Segmented
              label="期間"
              value={range}
              options={rangeOptions}
              onChange={onRange}
              className="mb-5"
            />
            <div
              className={cn("transition-opacity duration-150", stale && "opacity-50")}
              aria-busy={stale || undefined}
            >
              {tab === "latency" ? (
                <LatencyTab service={service} />
              ) : (
                <OverviewTab service={service} />
              )}
            </div>
          </>
        )}
      </SectionLayout>
    </>
  );
}

function OverviewTab({ service }: { service: ServiceDetail }) {
  const now = Date.parse(service.checkedAt);
  const cert = certificate(service.certExpiresAt, now);
  const scrub = useScrub(service.availability.length);
  const shown = rangeLabel[service.range];
  const periodUptime = {
    "24h": service.uptime.day,
    "7d": service.uptime.week,
    "30d": service.uptime.month,
  }[service.range];
  const slot =
    scrub.index === null
      ? null
      : slotWindow(
          Date.parse(service.checkedAt),
          service.stepSeconds,
          service.availability.length,
          scrub.index,
        );
  return (
    <>
      <Section
        caption={`${shown}可用率`}
        action={
          <span className="text-muted-foreground tabular-nums">
            {slot ? windowText(slot.start, slot.end) : "整段"}{" "}
            <span className="font-medium text-foreground">
              {percent(slot ? (service.availability[scrub.index!] ?? null) : periodUptime)}
            </span>
          </span>
        }
      >
        <li className="px-4 pt-3.5 pb-2.5">
          <HistoryStrip
            history={service.availability}
            end={service.checkedAt}
            stepSeconds={service.stepSeconds}
            scrub={scrub}
            label={`${shown}可用率`}
            className="h-8"
          />
          <p className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
            <span>{rangeStart[service.range]}</span>
            <span>現在</span>
          </p>
        </li>
      </Section>
      <Section caption="可用率">
        <Row label="24 小時" value={percent(service.uptime.day)} />
        <Row label="7 天" value={percent(service.uptime.week)} />
        <Row label="30 天" value={percent(service.uptime.month)} />
      </Section>
      <Section caption="目前">
        <Row icon={Timer} label="回應時間" value={latencyText(service.latencyMs)} />
        <Row
          icon={ShieldCheck}
          label="TLS 憑證"
          value={cert.text}
          tone={cert.tone === "bad" ? "bad" : cert.tone === "warn" ? "warn" : "default"}
        />
      </Section>
    </>
  );
}

function LatencyTab({ service }: { service: ServiceDetail }) {
  const scrub = useScrub(service.availability.length);
  // 回應時間 (the server's own time) by default; 總時間 adds DNS and a new connection.
  const [measure, setMeasure] = useState<Measure>("server");
  const plotted = measure === "server" ? service.latency : service.total;
  const median = seriesStats(plotted.p50);
  const p95 = seriesStats(plotted.p95);
  const shown = rangeLabel[service.range];
  return (
    <>
      {/* One control row per page: the period above; which time is a menu on the caption. */}
      <Section
        label={measureLabel[measure]}
        caption={<MeasureMenu value={measure} onChange={setMeasure} />}
        info={latencyInfo}
        action={
          <span className="text-muted-foreground tabular-nums">
            目前{" "}
            <span className="text-foreground">
              {latencyText(measure === "server" ? service.latencyMs : service.totalMs)}
            </span>
          </span>
        }
      >
        <li className="px-4 py-3.5">
          <LineChart
            series={[
              { label: "中位數", values: plotted.p50, tone: "ink" },
              { label: "P95", values: plotted.p95, tone: "blue" },
            ]}
            ceiling={chartCeiling([...plotted.p50, ...plotted.p95])}
            format={latencyText}
            end={service.checkedAt}
            stepSeconds={service.stepSeconds}
            startLabel={rangeStart[service.range]}
            summary={
              median && p95
                ? `${shown}${measureLabel[measure]}：中位數平均 ${latencyText(Math.round(median.mean))}，P95 最高 ${latencyText(p95.max)}`
                : `${shown}沒有${measureLabel[measure]}資料`
            }
            scrub={scrub}
          />
        </li>
      </Section>
      <Section caption="時間組成" info={`${shown}每次檢測的平均時間組成。${latencyInfo}`}>
        <li className="px-4 py-3.5">
          <PhaseBar values={service.phasesMs} />
        </li>
      </Section>
    </>
  );
}

/** 回應時間 or 總時間, as a menu on the chart's caption. */
function MeasureMenu({ value, onChange }: { value: Measure; onChange: (value: Measure) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`時間計算：${measureLabel[value]}`}
        className="-mx-1.5 inline-flex min-h-7 items-center gap-0.5 rounded-full px-1.5 text-[13px] font-medium text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-inset data-[state=open]:bg-muted"
      >
        {measureLabel[value]}
        <ChevronsUpDown className="size-3.5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-40">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as Measure)}>
          {measureOptions.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
