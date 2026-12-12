import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Globe,
  KeyRound,
  LogOut,
  Network,
  Power,
  ScanSearch,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DeletionReview } from "@/components/deletion-review";
import { InsetGroup, Row, ToggleRow, type RowTone } from "@/components/inset-group";
import { InfoTip } from "@/components/info-tip";
import { relativeTime } from "@/features/operations/sync/model";
import {
  deleteAppRoute,
  updateAppRoute,
  type AppRoute,
  type AppRoutesOverview,
  type GatewaySync,
} from "../client";
import { useNow } from "@/hooks/use-now";
import { recordEdit, useGatewaySync, useRouteSave } from "../lib/route-saves";
import type { RouteSection } from "../lib/sub-path";
import { latestTarget, receiptTarget, syncStatus, type SyncStatus } from "../lib/sync-status";
import { SaveFeedback } from "./save-feedback";
import { AccessRows } from "./access-pages";
import { revokeRouteSessions } from "../access-client";
import { SectionSheet } from "./section-view";
import { ingressLabel, routeErrorMessage, upstreamText } from "./shared";

type RouteProps = {
  data: AppRoutesOverview;
  route: AppRoute;
  reload: () => void;
};

/** The route's sync state right now: after a save, that save's; otherwise the newest config. */
export function useRouteStatus(data: AppRoutesOverview, route: AppRoute): SyncStatus {
  const sync = useGatewaySync(data.sync);
  const save = useRouteSave(route.id);
  const now = useNow(1_000);
  return data.configured
    ? syncStatus(
        sync,
        save ? receiptTarget(save.receipt, save.at) : latestTarget(sync, now),
        route.id,
        now,
      )
    : syncStatus(sync, { configVersion: null, generation: null, since: now }, route.id, now);
}

export const syncTone = (status: SyncStatus) =>
  status.tone === "good" ? "good" : status.tone === "warn" ? "warn" : "quiet";

/**
 * One route setting at a time, edited in a sheet over the tab. Each `open` starts a fresh edit;
 * the shown section is kept while the sheet closes so its content does not vanish.
 */
function useSectionSheets({ data, route, reload }: RouteProps) {
  const [editing, setEditing] = useState<RouteSection | null>(null);
  const [shown, setShown] = useState<RouteSection>("general");
  const [session, setSession] = useState(0);
  return {
    open: (section: RouteSection) => {
      setSession((current) => current + 1);
      setShown(section);
      setEditing(section);
    },
    sheet: (
      <SectionSheet
        key={`${route.id}:${shown}:${session}`}
        data={data}
        route={route}
        section={shown}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        reload={reload}
      />
    ),
  };
}

/**
 * 概覽 of a route: what it does (this address → that internal service) with whether the
 * gateways serve its latest version, the switch, and where it points, each one tap away in a
 * sheet. Every save applies at once, with 「已生效 · 復原」 right here.
 */
export function RouteOverview({
  data,
  route,
  reload,
  onDeleted,
  settingsHref,
}: RouteProps & {
  /** Undoing the route's creation deletes it. */
  onDeleted: () => void;
  /** The tab's own URL: each setting gets a real link (the sheet opens in place). */
  settingsHref: string;
}) {
  const [busy, setBusy] = useState(false);
  const sheets = useSectionSheets({ data, route, reload });
  const sync = useGatewaySync(data.sync);
  const save = useRouteSave(route.id);
  const status = useRouteStatus(data, route);

  async function toggle(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await updateAppRoute(route.id, route.revision, { enabled });
      recordEdit(route.id, saved.receipt, route.revision);
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法更新這個自架服務。"));
      reload();
    } finally {
      setBusy(false);
    }
  }

  const section = (name: RouteSection) => `${settingsHref}#${name}`;
  const row = (name: RouteSection) => ({
    href: section(name),
    onNavigate: () => sheets.open(name),
  });
  return (
    <>
      <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="-mt-2 mb-3" />
      <InsetGroup
        caption="連線"
        info="儲存後立即生效，10 秒內可以復原；較早的版本在「活動」還原。"
        footnote={!save && status.tone === "warn" ? status.hint : undefined}
      >
        <Row
          icon={Globe}
          label="網址"
          detail={<span className="font-mono">{route.hostname}</span>}
          {...row("general")}
        />
        <Row
          icon={Network}
          label="入口"
          value={`${ingressLabel[route.ingress]}${route.ingress === "WAN" && !data.wanConfigured ? " · 尚未啟用" : ""}`}
          {...row("ingress")}
        />
        <Row
          icon={Server}
          label="目的服務"
          detail={<span className="font-mono">{upstreamText(route)}</span>}
          {...row("target")}
        />
      </InsetGroup>
      <InsetGroup caption="狀態" info="停用時，開啟網址會看到「服務暫停中」。">
        <ToggleRow
          icon={Power}
          label="啟用"
          checked={route.enabled}
          busy={busy}
          onChange={(enabled) => void toggle(enabled)}
        />
      </InsetGroup>
      {sheets.sheet}
    </>
  );
}

/** 存取 of a route: who may open it and from where (the sign-in app and visibility follow). */
export function RouteAccessSettings({
  data,
  route,
  reload,
  settingsHref,
  pageHref,
  goPage,
}: RouteProps & {
  settingsHref: string;
  /** The pages below 存取 (存取方式, 帳號, 存取預覽, 服務權杖). */
  pageHref: (page: "mode" | "members" | "externals" | "preview" | "tokens") => string;
  goPage: (page: "mode" | "members" | "externals" | "preview" | "tokens") => void;
}) {
  const sheets = useSectionSheets({ data, route, reload });
  const sync = useGatewaySync(data.sync);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const section = (name: RouteSection) => ({
    href: `${settingsHref}#${name}`,
    onNavigate: () => sheets.open(name),
  });
  const page = (name: "preview" | "tokens") => ({
    href: pageHref(name),
    onNavigate: () => goPage(name),
  });
  return (
    <>
      <SaveFeedback route={route} sync={sync} className="-mt-2 mb-3" />
      <InsetGroup caption="誰可以開啟" info="「規則」可以讓個別路徑不同。儲存後立即生效。">
        <AccessRows route={route} hrefOf={pageHref} go={goPage} />
        <Row
          icon={Shield}
          label="來源 IP"
          value={route.sourceAllowlist.length ? route.sourceAllowlist.join("、") : "不限制"}
          {...section("allowlist")}
        />
      </InsetGroup>
      <InsetGroup caption="工具">
        <Row icon={ScanSearch} label="存取預覽" {...page("preview")} />
        <Row icon={KeyRound} label="服務權杖" {...page("tokens")} />
        <Row
          icon={LogOut}
          label="登出所有人"
          destructive
          busy={signingOut}
          onClick={() => setConfirmSignOut(true)}
        />
      </InsetGroup>
      <ConfirmDialog
        open={confirmSignOut}
        onOpenChange={setConfirmSignOut}
        destructive
        busy={signingOut}
        title={`登出 ${route.hostname} 的所有人？`}
        description="每個人下次開啟時都要重新登入。"
        confirmLabel="登出所有人"
        onConfirm={async () => {
          setSigningOut(true);
          try {
            const { members, guests } = await revokeRouteSessions(route.id);
            toast.success(
              members + guests ? `已登出 ${members + guests} 個工作階段` : "目前沒有人登入",
            );
            setConfirmSignOut(false);
          } catch (failure) {
            toast.error(routeErrorMessage(failure, "暫時無法登出。"));
          } finally {
            setSigningOut(false);
          }
        }}
      />
      {sheets.sheet}
    </>
  );
}

/**
 * 同步 of a route: whether every gateway serves its newest version, and each gateway's view of
 * it. The page re-reads by itself while a gateway is still taking a change.
 */
export function RouteSync({
  data,
  route,
  onDeleted,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  onDeleted: () => void;
}) {
  const sync = useGatewaySync(data.sync);
  const status = useRouteStatus(data, route);
  const Icon =
    status.state === "applied" ? CheckCircle2 : status.state === "syncing" ? Clock3 : CircleAlert;
  return (
    <>
      <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="-mt-2 mb-3" />
      <InsetGroup label="同步狀態" footnote={status.tone === "good" ? undefined : status.hint}>
        <Row
          icon={Icon}
          label={
            <span
              className={
                status.tone === "good"
                  ? "text-success"
                  : status.tone === "warn"
                    ? "text-warning"
                    : undefined
              }
            >
              {status.label}
            </span>
          }
        />
      </InsetGroup>
      <InsetGroup caption="閘道" info="改設定後會自動套用，不需重新啟動閘道。">
        {sync.agents.length === 0 ? (
          <Row icon={Server} label="還沒有閘道連線過" />
        ) : (
          sync.agents.map((agent) => (
            <GatewayRow key={agent.agentId} agent={agent} route={route} sync={sync} />
          ))
        )}
      </InsetGroup>
    </>
  );
}

/**
 * One gateway, in plain words: whether this route's settings are in effect there. The pod name and
 * the configuration number are diagnostics, behind the ⓘ.
 */
function GatewayRow({
  agent,
  route,
  sync,
}: {
  agent: GatewaySync["agents"][number];
  route: AppRoute;
  sync: GatewaySync;
}) {
  const now = useNow(30_000);
  const errors = agent.routeErrors.filter((error) => error.routeId === route.id);
  const failing = errors.some((error) => error.code !== "direct_unavailable");
  const behind = sync.configVersion !== null && (agent.appliedVersion ?? 0) < sync.configVersion;
  const seen = relativeTime(agent.lastSeenAt, now);
  const [value, tone, detail]: [string, RowTone, string] = !agent.online
    ? ["離線", "muted", `最後連線 ${seen}`]
    : failing
      ? ["無法套用", "warn", `${errors.length} 個問題`]
      : behind
        ? ["同步中", "muted", "正在套用設定"]
        : ["已同步", "good", `設定已同步 · ${seen}`];
  return (
    <Row
      icon={Server}
      label={
        <>
          閘道
          <InfoTip label="這個閘道">
            {agent.agentId}
            {agent.agentVersion ? ` · ${agent.agentVersion}` : ""} · 設定第{" "}
            {agent.appliedVersion ?? "–"} 版
          </InfoTip>
        </>
      }
      detail={detail}
      value={value}
      tone={tone}
    />
  );
}

/**
 * Deleting a route removes its entry too, and the address stops working at once. A linked sign-in
 * app stays by default (it becomes its own entry again); deleting it as well is a cascade, so it
 * is reviewed and then held.
 */
export function DeleteRoute({
  route,
  linkedSso,
  onDeleted,
}: {
  route: AppRoute;
  /** The route's sign-in app; `name` is null when someone else manages it. */
  linkedSso: { name: string | null; manageable: boolean } | null;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [withSso, setWithSso] = useState(false);

  async function remove(deleteSso: boolean) {
    setBusy(true);
    try {
      const { removalPending } = await deleteAppRoute(route.id, deleteSso);
      toast.success(
        removalPending
          ? `已刪除 ${route.hostname}，閘道將在 30 秒內停止提供`
          : `已刪除 ${route.hostname}`,
      );
      onDeleted();
      return true;
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法刪除。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const ssoName = `單一登入「${linkedSso?.name ?? route.name}」`;
  return (
    <InsetGroup label="刪除自架服務">
      <Row
        icon={Trash2}
        label="刪除自架服務"
        destructive
        onClick={() => {
          setWithSso(false);
          setConfirm(true);
        }}
      />
      {linkedSso ? (
        <DeletionReview
          open={confirm}
          onOpenChange={setConfirm}
          title={`刪除 ${route.hostname}？`}
          removed={[
            `自架服務 ${route.hostname}，立即從閘道移除`,
            `應用「${route.name}」`,
            ...(withSso ? [`${ssoName}和它的憑證，服務無法再用 Keyway 登入`] : []),
          ]}
          kept={withSso ? [] : [`${ssoName}：變回應用目錄裡的獨立應用，設定與憑證不變`]}
          hold={withSso}
          summary={`${route.hostname}、應用和${ssoName}會一起刪除。`}
          confirmLabel="刪除自架服務"
          onDelete={() => remove(withSso)}
        >
          {linkedSso.manageable && (
            <InsetGroup inset label="也刪除單一登入" className="mb-0">
              <ToggleRow label={`也刪除${ssoName}`} checked={withSso} onChange={setWithSso} />
            </InsetGroup>
          )}
        </DeletionReview>
      ) : (
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          destructive
          busy={busy}
          title={`刪除 ${route.hostname}？`}
          description="應用一併移除，這個網址立即停止運作。"
          confirmLabel="刪除自架服務"
          onConfirm={async () => {
            await remove(false);
            setConfirm(false);
          }}
        />
      )}
    </InsetGroup>
  );
}
