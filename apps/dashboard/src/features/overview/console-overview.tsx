import { getAdminApps } from "@/api/client";
import { PageHeader } from "@/components/page-layout";
import { loadAppRoutes } from "@/features/app-routes/client";
import { auditList } from "@/features/operations/audit-list";
import { actorText } from "@/features/operations/audit/present";
import { countUsers } from "@/features/users/lib/user-list";
import { auditActionLabel, auditTargetLabel } from "@/lib/audit-labels";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { consoleAttention } from "./model";
import { AttentionList, OverviewRow, OverviewSection, rowList, SectionState } from "./parts";

/**
 * 管理總覽: routes and gateways out of sync, accounts waiting to start, counts and the latest
 * audit events. Only existing reads, shared with the pages each item links to.
 */
export function ConsoleOverview() {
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
  const attention = consoleAttention({
    pendingUsers: pending.status === "ready" ? pending.value : null,
    passkeyless: passkeyless.status === "ready" ? passkeyless.value : null,
    sync: routes.status === "ready" ? routes.value.sync : null,
  });
  const waiting = pending.status === "loading" || routes.status === "loading";

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "管理主控台", href: "/admin" }]}
        title="管理總覽"
        description="帳號、應用與需要處理的事。"
      />
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
        <OverviewSection title="需要處理" className="lg:col-span-2">
          <AttentionList items={attention} loading={waiting} empty="目前沒有待處理的事。" />
        </OverviewSection>
        <LabCounts
          pending={pending.status === "ready" ? pending.value : undefined}
          passkeyless={passkeyless.status === "ready" ? passkeyless.value : undefined}
        />
        <OverviewSection
          title="最新稽核紀錄"
          more={{ href: "/admin/audit", label: "稽核紀錄" }}
          className="lg:col-span-2"
        >
          <LatestAudit />
        </OverviewSection>
      </div>
    </>
  );
}

/** Accounts, apps and routes; each opens its list. */
function LabCounts({ pending, passkeyless }: { pending?: number; passkeyless?: number }) {
  const [members] = useResource(
    (signal) => countUsers({}, signal),
    ["admin", "users", "count", "all"],
    true,
  );
  const total = members.status === "ready" ? members.value : undefined;
  const [apps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const count = (status: string, value: number | undefined) =>
    status === "ready" && value !== undefined ? `${value}` : "…";
  return (
    <OverviewSection title="資源">
      <ul className={rowList}>
        <OverviewRow
          href="/admin/users"
          title="帳號"
          detail={
            pending === undefined
              ? undefined
              : [pending && `${pending} 個待啟用`, passkeyless && `${passkeyless} 個沒有 Passkey`]
                  .filter(Boolean)
                  .join(" · ") || "全部已啟用並設定 Passkey"
          }
          trailing={total === undefined ? "…" : `${total}`}
        />
        <OverviewRow
          href="/admin/apps"
          title="應用目錄"
          trailing={count(apps.status, apps.status === "ready" ? apps.value.length : undefined)}
        />
        <OverviewRow
          href="/admin/routes"
          title="自架服務"
          trailing={count(
            routes.status,
            routes.status === "ready" ? routes.value.routes.length : undefined,
          )}
        />
      </ul>
    </OverviewSection>
  );
}

function LatestAudit() {
  const audit = useCursorList(auditList);
  if (audit.status !== "ready")
    return <SectionState status={audit.status} error="稽核紀錄暫時無法載入。" />;
  if (!audit.items.length)
    return <p className="px-1 py-3 text-[14px] text-muted-foreground">還沒有稽核紀錄。</p>;
  return (
    <ul className={rowList}>
      {audit.items.slice(0, 6).map((event) => (
        <OverviewRow
          key={event.id}
          href="/admin/audit"
          tone={event.outcome === "failure" ? "bad" : undefined}
          title={auditActionLabel(event.action)}
          detail={[actorText(event), auditTargetLabel(event.targetType)].join(" · ")}
          trailing={formatShortDate(event.createdAt)}
        />
      ))}
    </ul>
  );
}
