import { ViewTransition } from "@/components/view-transition";
import { useQuery } from "@tanstack/react-query";
import { Activity, History } from "lucide-react";
import type { Me } from "@/api/contract";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { useNestedPages } from "@/lib/nested-pages";
import { NavigationRow, Section, ValueRow } from "@/ui/list";
import { EmptyState, PageState } from "@/ui/page-layout";
import { ListSkeleton } from "@/ui/skeleton";
import { formatDateTime } from "@/ui/lib/format";
import { ActiveAlerts } from "./active-alerts";
import { StateDot } from "./charts";
import { loadActiveAlerts, loadMonitoring, loadIncidents } from "./client";
import { IncidentList, IncidentSummary } from "./incidents-view";
import { overallSummary, stateLabel, stateTone } from "./model";
import { ServiceRow, SummaryLine } from "./overview";
import { ServiceView } from "./service-view";
import { parseView, viewPath } from "./view-path";

const refresh = { refetchInterval: 60_000, staleTime: 0, gcTime: 0, retry: false };
const home = { label: "服務狀態", href: "/status" };

export function StatusPage({
  me,
  root = { href: "/", label: "我的工作區" },
}: {
  me: Pick<Me, "id" | "roles">;
  root?: { href: string; label: string };
}) {
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const admin = me.roles.includes("admin");
  const result = useQuery({
    ...refresh,
    queryKey: ["status", me.id, admin],
    queryFn: ({ signal }) => loadMonitoring(signal),
  });
  const data = result.data;
  const failed = result.isError || (data?.configured && data.view === "admin" && !admin);
  // An administrator can receive Alertmanager events even without Prometheus queries.
  // A member projection wins over a stale administrator role in an already open tab.
  const services = data?.configured && data.view === "admin" ? data.services : [];
  const detail =
    typeof view === "object" && services.some((service) => service.id === view.id) ? view : null;
  const incidents = view === "incidents" && services.length > 0;
  const showAlerts =
    admin &&
    !failed &&
    !!data &&
    (!data.configured || data.view === "admin") &&
    !detail &&
    !incidents;
  const alerts = useQuery({
    ...refresh,
    queryKey: ["status", me.id, "active-alerts", admin],
    queryFn: ({ signal }) => loadActiveAlerts(signal),
    enabled: showAlerts,
  });
  const attention = showAlerts && (
    <ActiveAlerts items={alerts.data} failed={alerts.isError} retry={() => void alerts.refetch()} />
  );
  const header = (
    <PageHeader
      title={home.label}
      breadcrumbs={[root, home]}
      actions={
        <RefreshButton
          onClick={() => {
            void result.refetch();
            if (showAlerts) void alerts.refetch();
          }}
          refreshing={result.isFetching || (showAlerts && alerts.isFetching)}
        />
      }
    />
  );
  if (failed || !data)
    return (
      <>
        {header}
        <PageState
          status={failed ? "error" : "loading"}
          message={failed ? "暫時無法取得服務狀態。" : undefined}
          onRetry={() => void result.refetch()}
          skeleton={<ListSkeleton variant="value" rows={4} />}
        />
      </>
    );
  if (!data.configured || data.services.length === 0)
    return (
      <>
        {header}
        {attention}
        <EmptyState icon={<Activity />} title={data.configured ? "尚無服務" : "尚未設定監控"} />
      </>
    );
  // Query strings never enable the detail request. Use only the server's public projection.
  if (data.view === "member") {
    const summary = overallSummary(data.services);
    return (
      <>
        {header}
        <Section caption={summary.text}>
          {data.services.map((service) => (
            <ValueRow
              key={service.name}
              label={service.name}
              leading={<StateDot tone={stateTone[service.state]} />}
              value={stateLabel[service.state]}
              tone={service.state === "down" ? "bad" : "default"}
            />
          ))}
        </Section>
      </>
    );
  }
  const open = (id: string) => go({ id, range: "24h", tab: "overview" });
  const onBack = () => back("services");
  if (incidents)
    return (
      <ViewTransition viewKey="incidents" depth={1}>
        <Incidents key={me.id} viewer={me.id} onBack={onBack} open={open} />
      </ViewTransition>
    );
  if (detail)
    return (
      <ViewTransition viewKey={`service/${detail.id}`} depth={2}>
        <ServiceView
          key={me.id + ":" + detail.id}
          id={detail.id}
          viewer={me.id}
          onBack={onBack}
          tab={detail.tab}
          range={detail.range}
          onRange={(range) => replace({ ...detail, range })}
          onTab={(tab) => replace({ ...detail, tab })}
        />
      </ViewTransition>
    );
  return (
    <ViewTransition viewKey="services" depth={0}>
      {header}
      <SummaryLine services={data.services} />
      {attention}
      <Section
        caption="服務"
        info="色帶顯示過去 30 天的可用率。灰色表示沒有檢測資料，小圖顯示近 24 小時的回應時間。"
        footer={`更新於 ${formatDateTime(data.checkedAt)}`}
      >
        {data.services.map((service) => (
          <ServiceRow
            key={service.id}
            service={service}
            historyEnd={data.historyEnd}
            stepSeconds={data.historyStepSeconds}
            onOpen={open}
          />
        ))}
      </Section>
      <Section>
        <NavigationRow
          icon={History}
          title="中斷紀錄"
          href={viewPath("incidents")}
          onNavigate={() => go("incidents")}
        />
      </Section>
    </ViewTransition>
  );
}

function Incidents({
  viewer,
  onBack,
  open,
}: {
  viewer: string;
  onBack: () => void;
  open: (id: string) => void;
}) {
  const result = useQuery({
    ...refresh,
    queryKey: ["status", viewer, "incidents"],
    queryFn: ({ signal }) => loadIncidents(signal),
  });
  const data = result.data;
  return (
    <>
      <PageHeader
        title="中斷紀錄"
        breadcrumbs={[
          { ...home, onNavigate: onBack },
          { label: "中斷紀錄", href: viewPath("incidents") },
        ]}
        refreshing={result.isFetching}
      />
      {result.isError || !data ? (
        <PageState
          status={result.isError ? "error" : "loading"}
          message={result.isError ? "暫時無法讀取中斷紀錄。" : undefined}
          onRetry={() => void result.refetch()}
          skeleton={<ListSkeleton variant="value" rows={4} />}
        />
      ) : (
        <>
          <IncidentSummary
            incidents={data.incidents}
            stepSeconds={data.stepSeconds}
            footnote={data.truncated ? `只列出最近 ${data.incidents.length} 次。` : undefined}
          />
          <IncidentList incidents={data.incidents} onOpen={open} />
        </>
      )}
    </>
  );
}
