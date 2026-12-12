import { ClipboardList, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getAudit } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import { InsetGroup, Row } from "@/components/inset-group";
import { EmptyState } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format-date";

/** What happened to an app, in words (never the raw event key). */
const actionLabels: Record<string, string> = {
  "application.create": "建立",
  "application.update": "修改設定",
  "application.enable": "啟用",
  "application.disable": "停用",
  "application.delete": "刪除",
  "application.link.icon.update": "更新連結圖示",
  "application.link.icon.remove": "移除連結圖示",
  "application.icon.update": "更新圖示",
  "application.icon.remove": "移除圖示",
  "application.link.create": "新增連結",
  "application.link.update": "修改連結",
  "application.link.delete": "刪除連結",
  "application.link.reorder": "調整連結順序",
  "application.sso.save": "儲存 SSO 接入設定",
  "application.sso.secret": "查看 client secret",
  "application.sso.rotate": "重新產生憑證",
  "application.sso.revoke": "撤銷登入憑證",
  "auth.saml": "SAML 登入",
};
const outcomeLabels: Record<string, string> = {
  success: "成功",
  failure: "失敗",
  denied: "拒絕",
};

/** One app's events, from the lab-wide audit log; rate-limit bookkeeping is left out. */
export const appEvents = (events: readonly AuditEvent[], appId: string) =>
  events.filter(
    (event) =>
      event.targetType === "application" &&
      event.targetId === appId &&
      actionLabels[event.action] !== undefined,
  );

const PAGE = 50;
/** Audit pages read per 「載入更早的紀錄」 before giving the reader what was found. */
const SCAN = 6;

/**
 * 活動 of an app (管理主控台): its changes, enables, credential views and SAML sign-ins, newest
 * first. The audit log has no per-app filter yet, so this reads the log page by page (a few at
 * a time) and keeps this app's events.
 */
export function EntryActivity({ appId }: { appId: string }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const stop = useRef<AbortController | null>(null);

  async function scan(from: string | undefined) {
    stop.current?.abort();
    const controller = new AbortController();
    stop.current = controller;
    setLoading(true);
    setError("");
    try {
      let next: string | undefined = from;
      let found: AuditEvent[] = [];
      for (let read = 0; read < SCAN; read += 1) {
        const page: AuditEvent[] = await getAudit(next, controller.signal);
        found = [...found, ...appEvents(page.slice(0, PAGE), appId)];
        next = page.length > PAGE ? page[PAGE - 1]!.id : undefined;
        if (!next || found.length >= 10) break;
      }
      if (controller.signal.aborted) return;
      setEvents((current) => (from ? [...current, ...found] : found));
      setCursor(next ?? null);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(errorMessage(failure, "讀不到稽核紀錄，請再試一次。"));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void scan(undefined);
    return () => stop.current?.abort();
    // A different app starts over.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [appId]);

  if (error && events.length === 0)
    return (
      <PageState
        status="error"
        message={error}
        onRetry={() => void scan(undefined)}
        skeleton={<ListSkeleton rows={4} />}
      />
    );
  if (cursor === undefined)
    return <PageState status="loading" skeleton={<ListSkeleton rows={4} />} />;
  return (
    <>
      {events.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title={cursor === null ? "沒有紀錄" : "最近沒有紀錄"}
          description={cursor === null ? undefined : "可以往前讀更早的稽核紀錄。"}
        />
      ) : (
        <InsetGroup label="活動" footnote={error || undefined}>
          {events.map((event) => (
            <Row
              key={event.id}
              label={actionLabels[event.action]}
              detail={`${event.actorName ?? "系統"} · ${formatDate(event.createdAt)}`}
              value={
                event.outcome === "success" ? undefined : (outcomeLabels[event.outcome] ?? "未完成")
              }
              tone="warn"
            />
          ))}
        </InsetGroup>
      )}
      {cursor !== null && (
        <InsetGroup label="更早的紀錄">
          <Row
            icon={History}
            label="載入更早的紀錄"
            action
            busy={loading}
            onClick={() => void scan(cursor)}
          />
        </InsetGroup>
      )}
    </>
  );
}
