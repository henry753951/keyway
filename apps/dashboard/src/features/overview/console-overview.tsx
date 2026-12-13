import { useQuery } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { getNasOverview } from "@/features/nas/client";
import { loadActiveAlerts, loadMonitoring } from "@/features/service-status/client";
import { overallSummary } from "@/features/service-status/model";
import { PageHeader } from "@/ui/page-layout";
import { getAdminApps } from "@/api/client";
import { loadAppRoutes } from "@/features/app-routes/client";
import { auditList } from "@/features/operations/audit-list";
import { actorText } from "@/features/operations/audit/present";
import { countUsers } from "@/features/users/lib/user-list";
import { auditActionLabel, auditTargetLabel } from "@/lib/audit-labels";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { consoleAttention, importantActivity } from "./model";
import {
  AttentionRows,
  HealthTile,
  OverviewNote,
  OverviewSection,
  OverviewRow,
  SectionState,
} from "./parts";

const refresh = { refetchInterval: 60_000, staleTime: 0, gcTime: 0, retry: false };

export function ConsoleOverview({ viewer }: { viewer: string }) {
  const [pending] = useResource(
    (signal) => countUsers({ status: "PENDING" }, signal),
    ["admin", "users", "count", "pending"],
    true,
  );
  const [passkeyless] = useResource(
    (signal) => countUsers({ status: "ACTIVE", passkey: "no" }, signal),
    ["admin", "users", "count", "passkeyless"],
    true,
  );
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const [members] = useResource(
    (signal) => countUsers({}, signal),
    ["admin", "users", "count", "all"],
    true,
  );

  const [apps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [nas] = useResource(getNasOverview, ["nas", "admin"], true, true);
  // Keep the same per-viewer keys and freshness rules as the status page. A failed
  // refresh must never claim all systems are healthy from a previous response.
  const monitoring = useQuery({
    ...refresh,
    queryKey: ["status", viewer, true],
    queryFn: ({ signal }) => loadMonitoring(signal),
  });
  const data = monitoring.isSuccess ? monitoring.data : undefined;
  const services = data?.configured ? data.services : null;
  const showAlerts = !!data && (!data.configured || data.view === "admin");
  const alerts = useQuery({
    ...refresh,
    queryKey: ["status", viewer, "active-alerts", true],
    queryFn: ({ signal }) => loadActiveAlerts(signal),
    enabled: showAlerts,
  });
  const attention = consoleAttention({
    alerts: showAlerts && !alerts.isError ? alerts.data : undefined,
    down: services?.filter((service) => service.state === "down").length,
    pendingUsers: pending.status === "ready" ? pending.value : null,
    passkeyless: passkeyless.status === "ready" ? passkeyless.value : null,
    sync: routes.status === "ready" ? routes.value.sync : null,
  });
  const reads = [pending, passkeyless, routes];
  const waiting =
    monitoring.isPending ||
    reads.some((read) => read.status === "loading") ||
    (showAlerts && alerts.isPending);
  const incomplete =
    monitoring.isError ||
    reads.some((read) => read.status === "error") ||
    (showAlerts && alerts.isError);
  const summary = services ? overallSummary(services) : null;
  return (
    <>
      <PageHeader phoneTitle="bar" title="管理總覽" info="服務、帳號與需要處理的問題。" />
      <div className="grid gap-8">
        {waiting || incomplete || attention.length > 0 ? (
          <OverviewSection title="需要處理">
            <SectionState
              status={waiting && !attention.length && !incomplete ? "loading" : "ready"}
              error=""
              rows={1}
            >
              <AttentionRows items={attention} />
              {incomplete && <OverviewNote>部分狀態暫時無法載入。</OverviewNote>}
            </SectionState>
          </OverviewSection>
        ) : (
          <p className="flex items-center gap-2 px-4 text-[15px] text-muted-foreground">
            <CircleCheck className="size-4 shrink-0" aria-hidden />
            目前沒有需要處理的事。
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 lg:gap-x-6">
          <HealthTile
            href="/status"
            label="服務狀態"
            value={services ? String(services.length) : monitoring.isPending ? "…" : "—"}
            tone={summary?.tone === "bad" ? "bad" : "quiet"}
            footnote={
              summary?.text ??
              (monitoring.isSuccess
                ? "尚未設定監控"
                : monitoring.isError
                  ? "暫時無法載入"
                  : undefined)
            }
          />
          <HealthTile
            href="/admin/users"
            label="帳號"
            value={members.status === "ready" ? String(members.value) : placeholder(members.status)}
            footnote={
              pending.status === "ready" && pending.value ? `${pending.value} 個待啟用` : undefined
            }
          />
        </div>
        <div className="grid gap-8 lg:grid-cols-2 lg:gap-x-6">
          <RecentActivity />
          <OverviewSection title="資源">
            <OverviewRow
              href="/admin/apps"
              title="應用目錄"
              trailing={apps.status === "ready" ? apps.value.length : placeholder(apps.status)}
            />
            <OverviewRow
              href="/admin/routes"
              title="自架服務"
              trailing={
                routes.status === "ready" ? routes.value.routes.length : placeholder(routes.status)
              }
            />
            <OverviewRow
              href="/admin/nas"
              title="NAS 帳號"
              trailing={
                nas.status === "ready"
                  ? nas.value.configured
                    ? nas.value.items.length
                    : "尚未設定"
                  : placeholder(nas.status)
              }
            />
          </OverviewSection>
        </div>
      </div>
    </>
  );
}
const placeholder = (status: string) => (status === "loading" ? "…" : "—");
/** 最近活動: the audit events an administrator should look at (changes, approvals, failures). */
function RecentActivity() {
  const audit = useCursorList(auditList);
  const events = audit.status === "ready" ? importantActivity(audit.items) : [];
  return (
    <OverviewSection
      title="最近活動"
      more={{ href: "/admin/audit", label: "稽核紀錄" }}
      className="h-full [&>ul]:h-full"
    >
      <SectionState status={audit.status} error="稽核紀錄暫時無法載入。" rows={4}>
        {events.length ? (
          events.map((event) => (
            <OverviewRow
              key={event.id}
              href="/admin/audit"
              tone={event.outcome === "failure" ? "bad" : undefined}
              title={auditActionLabel(event.action)}
              detail={[actorText(event), auditTargetLabel(event.targetType)].join(" · ")}
              trailing={formatShortDate(event.createdAt)}
            />
          ))
        ) : (
          <OverviewNote>最近沒有需要注意的活動。</OverviewNote>
        )}
      </SectionState>
    </OverviewSection>
  );
}
