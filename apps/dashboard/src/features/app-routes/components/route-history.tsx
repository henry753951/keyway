import { Check, History, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row, RowButton } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import {
  loadRouteHistory,
  revertAppRoute,
  routeSuffixes,
  effectiveHost,
  type AppRoute,
  type AppRoutesOverview,
  type RouteRevision,
  type RouteSnapshot,
} from "../client";
import { recordSave } from "../lib/route-saves";
import { widening, wideningText } from "../lib/widening";
import { ingressLabel, policyText, roleNames, routeErrorMessage, upstreamText } from "./shared";

const sourceLabel: Record<RouteRevision["source"], string> = {
  WEB: "網頁",
  REVERT: "復原",
  SYSTEM: "系統",
  MIGRATION: "升級",
  API: "API 權杖",
};

export const snapshotFieldLabel: Record<string, string> = {
  name: "名稱",
  hostnameLabel: "網址",
  zone: "分區",
  namespace: "個人網址",
  customHost: "網址",
  ingress: "入口方式",
  upstream: "目的服務",
  enabled: "狀態",
  access: "誰可以開啟",
  accessRoles: "可開啟的角色",
  sourceAllowlist: "來源 IP 限制",
  listed: "顯示在應用",
  directoryRoles: "應用可見範圍",
  category: "類別",
  rules: "路徑規則",
  tokenHeader: "權杖標頭",
};

/** One field of a saved version as short text, e.g. 「目的服務 http://10.0.0.5:8080」. */
function fieldText(
  field: string,
  snapshot: RouteSnapshot,
  data: Pick<AppRoutesOverview, "roles" | "suffix" | "internalSuffix">,
): string {
  switch (field) {
    case "zone":
    case "namespace":
    case "hostnameLabel":
    case "customHost":
      return effectiveHost(snapshot, routeSuffixes(data));
    case "ingress":
      return ingressLabel[snapshot.ingress];
    case "upstream":
      return upstreamText(snapshot);
    case "enabled":
      return snapshot.enabled ? "啟用" : "停用";
    case "access":
      return policyText(snapshot.access);
    case "accessRoles":
      return roleNames(snapshot.accessRoles, data.roles);
    case "directoryRoles":
      return roleNames(snapshot.directoryRoles, data.roles);
    case "sourceAllowlist":
      return snapshot.sourceAllowlist.join("、") || "不限制";
    case "listed":
      return snapshot.listed ? "顯示" : "不顯示";
    case "rules":
      return snapshot.rules.length ? `${snapshot.rules.length} 條` : "無";
    case "tokenHeader":
      return snapshot.tokenHeader ?? "Authorization";
    case "name":
      return snapshot.name;
    case "category":
      return snapshot.category;
    default:
      return "";
  }
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("zh-Hant-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * 活動 of a route: its saved versions, newest first, each with what it changed and who saved it
 * (web, a revert, the system or a migration). 「還原成這個版本」 puts back what later versions
 * changed, as a new change (widening ones are confirmed first, like any edit).
 */
export function RouteHistory({
  data,
  route,
  reload,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  reload: () => void;
}) {
  const [revisions, setRevisions] = useState<RouteRevision[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<RouteRevision | null>(null);
  // What the confirm dialog shows; kept while it closes so the text does not blank out.
  const [asked, setAsked] = useState<RouteRevision | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    loadRouteHistory(route.id, stop.signal)
      .then((page) => {
        setFailed("");
        setRevisions(page.revisions);
        setNext(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (!stop.signal.aborted) setFailed(routeErrorMessage(failure, "暫時無法讀取變更紀錄。"));
      });
    return () => stop.abort();
  }, [route.id, route.revision, attempt]);

  async function more() {
    if (next === null) return;
    const page = await loadRouteHistory(route.id, new AbortController().signal, next).catch(
      () => null,
    );
    if (!page) return;
    setRevisions((current) => [...(current ?? []), ...page.revisions]);
    setNext(page.nextCursor);
  }

  async function restore(revision: RouteRevision) {
    setBusy(revision.revision);
    try {
      const saved = await revertAppRoute(route.id, revision.revision, route.revision);
      recordSave({
        routeId: route.id,
        receipt: saved.receipt,
        label: `已還原到第 ${revision.revision} 版`,
        undo:
          saved.receipt.revision > route.revision
            ? {
                kind: "revert",
                toRevision: route.revision,
                expectedRevision: saved.receipt.revision,
              }
            : null,
      });
      reload();
    } catch (failure) {
      toast.error(
        failure instanceof ApiError && failure.code === "route_revision_conflict"
          ? "這個自架服務剛被修改，請重新開啟變更紀錄再試。"
          : routeErrorMessage(failure, "暫時無法還原。"),
      );
    } finally {
      setBusy(null);
    }
  }

  const host = (snapshot: RouteSnapshot) => effectiveHost(snapshot, routeSuffixes(data));
  const reasons = (revision: RouteRevision) =>
    revision.snapshot
      ? widening(
          { ...route, access: route.accessPolicy, rules: route.rules },
          { ...revision.snapshot, rules: revision.snapshot.rules },
        )
      : [];

  const what = (revision: RouteRevision) => {
    const fields = revision.changed.filter((field) => snapshotFieldLabel[field]);
    if (revision.source === "MIGRATION") return "開始記錄時的設定";
    if (fields.length === 0) return "建立自架服務";
    return fields
      .map((field) =>
        revision.snapshot
          ? `${snapshotFieldLabel[field]}：${fieldText(field, revision.snapshot, data)}`
          : snapshotFieldLabel[field],
      )
      .join("；");
  };
  const who = (revision: RouteRevision) =>
    revision.actor
      ? revision.source === "WEB"
        ? revision.actor.name
        : `${revision.actor.name}（${sourceLabel[revision.source]}）`
      : sourceLabel[revision.source];

  return (
    <>
      {failed ? (
        <PageState
          skeleton={<ListSkeleton rows={3} />}
          status="error"
          message={failed}
          onRetry={() => {
            setFailed("");
            setAttempt((current) => current + 1);
          }}
        />
      ) : !revisions ? (
        <PageState status="loading" skeleton={<ListSkeleton rows={3} />} />
      ) : (
        <InsetGroup caption="版本" info="保留最近 50 個版本。還原會成為一次新的變更，立即生效。">
          {revisions.map((revision) => {
            const current = revision.revision === route.revision;
            return (
              <Row
                key={revision.revision}
                icon={current ? Check : revision.changed.length ? Pencil : Plus}
                label={<span className="[overflow-wrap:anywhere]">{what(revision)}</span>}
                detail={[
                  `第 ${revision.revision} 版`,
                  when(revision.createdAt),
                  who(revision),
                ].join(" · ")}
                value={current ? "目前" : undefined}
                tone="good"
                trailing={
                  !current && revision.snapshot ? (
                    <RowButton
                      label={`還原成第 ${revision.revision} 版`}
                      busy={busy === revision.revision}
                      disabled={busy !== null}
                      onClick={() => {
                        if (!reasons(revision).length) return void restore(revision);
                        setAsked(revision);
                        setConfirm(revision);
                      }}
                    >
                      還原
                    </RowButton>
                  ) : undefined
                }
              />
            );
          })}
          {next !== null && (
            <Row icon={History} label="更早的版本" action onClick={() => void more()} />
          )}
        </InsetGroup>
      )}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(value) => !value && setConfirm(null)}
        destructive
        busy={busy !== null}
        title={`還原成第 ${asked?.revision ?? ""} 版？`}
        description={
          asked?.snapshot
            ? reasons(asked)
                .map((reason) =>
                  wideningText(reason, { before: route.hostname, after: host(asked.snapshot!) }),
                )
                .join(" ")
            : undefined
        }
        confirmLabel="還原"
        onConfirm={async () => {
          if (confirm) await restore(confirm);
          setConfirm(null);
        }}
      />
    </>
  );
}
