import { ViewTransition } from "@/components/view-transition";
import { LogOut, Monitor, MonitorSmartphone, Smartphone, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { getSessions, revokeAllSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row, RowButton } from "@/components/inset-group";
import { EmptyState, Notice, PageHeader } from "@/components/page-layout";
import { ListSkeleton } from "@/components/skeletons";
import { PageState } from "@/components/loading";
import {
  ThisDeviceRequestsRow,
  OtherDevicesRequestsSection,
} from "@/features/auth/device-approval/setting-rows";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";
import {
  cliSessionName,
  cliSessionsKey,
  getCliSessions,
  revokeCliSession,
  type CliSession,
} from "../cli-sessions";
import { securityCrumbs } from "../crumbs";
import { deviceEntries, type DeviceEntry } from "../session-entries";

const methodLabel: Record<AccountSession["authMethod"], string> = {
  INVITE: "邀請連結",
  DEVICE: "其他裝置核准",
  EMAIL: "Email 驗證碼",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
};

const isPhone = (device: string) => /iOS|iPhone|iPad|Android/.test(device);

const BASE = "/security/sessions";
/** How many other browsers 登入裝置 shows before 全部登入裝置. */
const RECENT = 3;

type View = { name: "list" } | { name: "all" };
const parseView = (pathname: string): View =>
  pathname.slice(BASE.length).replace(/\/$/, "") === "/all" ? { name: "all" } : { name: "list" };
const viewPath = (view: View) => (view.name === "all" ? `${BASE}/all` : BASE);

type Pending =
  | { kind: "cli"; session: CliSession }
  | { kind: "entry"; entry: DeviceEntry }
  | { kind: "all" }
  | null;

/**
 * 帳號安全 › 登入裝置: this device, the few other browsers used last, and 全部登入裝置, a page of
 * every sign-in with 登出所有裝置. Every row can be signed out; the current device's sign-out
 * signs this browser out too.
 */
export function SessionsPage({ onLogout }: { onLogout: () => void }) {
  const [sessions, reload] = useResource(getSessions, ["account", "sessions"], false, true);
  const [cli, reloadCli] = useResource(getCliSessions, cliSessionsKey, false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  const [pending, setPending] = useState<Pending>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  // Fixed when the page opens; the list itself is re-read on every visit.
  const [now] = useState(() => Date.now());

  const all = sessions.status === "ready" ? deviceEntries(sessions.value, now) : [];
  const current = all.filter((entry) => entry.current);
  const others = all.filter((entry) => !entry.current);
  const recent = others.slice(0, RECENT);
  const cliEntries = cli.status === "ready" ? cli.value : [];
  const count = all.length + cliEntries.length;
  const cliList =
    cli.status === "ready" && !cliEntries.length ? null : (
      <InsetGroup caption="命令列登入" info="每次 CLI 登入各列一筆，撤銷後該次登入的權杖立即失效。">
        <PageState
          skeleton={<ListSkeleton rows={3} />}
          status={cli.status}
          message={cli.status === "error" ? cli.message : undefined}
          onRetry={reloadCli}
        >
          {(view.name === "all" ? cliEntries : cliEntries.slice(0, RECENT)).map((session) => {
            const name = cliSessionName(session);
            return (
              <Row
                key={session.id}
                icon={SquareTerminal}
                label={name}
                detail={
                  session.lastUsedAt
                    ? `最近使用 ${formatShortDate(session.lastUsedAt)}`
                    : `登入於 ${formatShortDate(session.createdAt)}`
                }
                trailing={
                  <RowButton
                    destructive
                    label={`撤銷 ${name} 的 CLI 登入`}
                    onClick={() => setPending({ kind: "cli", session })}
                  >
                    撤銷
                  </RowButton>
                }
              />
            );
          })}
        </PageState>
      </InsetGroup>
    );

  async function confirm() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      if (pending.kind === "all") {
        await revokeAllSessions();
        onLogout();
      } else if (pending.kind === "cli") {
        await revokeCliSession(pending.session.id);
        if (pending.session.current) onLogout();
      } else {
        await Promise.all(pending.entry.sessions.map((session) => revokeSession(session.id)));
        if (pending.entry.current) onLogout();
        else reload();
      }
    } catch (failure) {
      setError(
        errorMessage(
          failure,
          pending.kind === "cli" ? "暫時無法撤銷這次 CLI 登入。" : "暫時無法登出這個裝置。",
        ),
      );
      if (pending.kind === "cli") reloadCli();
      else reload();
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  const row = (entry: DeviceEntry) => {
    const [latest] = entry.sessions;
    const method =
      latest!.authMethod === "DEVICE" && latest!.approvedBy
        ? `由 ${latest!.approvedBy} 核准`
        : methodLabel[latest!.authMethod];
    const when =
      entry.sessions.length > 1
        ? `${entry.sessions.length} 次登入 · 最近 ${formatShortDate(latest!.createdAt)}`
        : `${method} · ${formatShortDate(latest!.createdAt)} 登入`;
    const detail = entry.current ? `這台裝置 · ${when}` : when;
    return (
      <Row
        key={entry.key}
        icon={isPhone(entry.device) ? Smartphone : Monitor}
        label={entry.device}
        detail={detail}
        trailing={
          <RowButton
            destructive
            label={`登出 ${entry.device}`}
            onClick={() => setPending({ kind: "entry", entry })}
          >
            登出
          </RowButton>
        }
      />
    );
  };

  const crumbs = securityCrumbs(
    { label: "登入裝置", href: BASE, onNavigate: () => back({ name: "list" }) },
    { label: "全部登入裝置", href: viewPath({ name: "all" }) },
  );

  let body: React.ReactNode;
  if (view.name === "all")
    body = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        {all.length > 0 && (
          <InsetGroup
            caption="瀏覽器"
            info="仍有效的登入，每次最長 30 天。同一個瀏覽器在同一個位址的多次登入合成一列。認不得的就登出，再檢查 Passkey。"
          >
            {current.map(row)}
            {others.map(row)}
          </InsetGroup>
        )}
        {cliList}
        <OtherDevicesRequestsSection
          devices={others.flatMap((entry) => {
            const latest = entry.sessions[0];
            return !latest || latest.acceptsSignInRequests === null
              ? []
              : [{ id: latest.id, device: entry.device, accepts: latest.acceptsSignInRequests }];
          })}
          onChanged={reload}
        />
        {count > 1 && (
          <InsetGroup label="登出所有裝置">
            <Row
              icon={LogOut}
              label="登出所有裝置"
              destructive
              onClick={() => setPending({ kind: "all" })}
            />
          </InsetGroup>
        )}
      </>
    );
  else if (count === 0 && cli.status === "ready")
    body = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        <EmptyState icon={<Monitor />} title="沒有登入中的裝置" />
      </>
    );
  else
    body = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        {current.length > 0 && (
          <InsetGroup caption="這台裝置">
            {current.map(row)}
            <ThisDeviceRequestsRow />
          </InsetGroup>
        )}
        {others.length > 0 && (
          <InsetGroup
            caption="其他裝置"
            info="最近用過的瀏覽器。仍有效的登入每次最長 30 天，認不得的就登出，再檢查 Passkey。"
          >
            {recent.map(row)}
          </InsetGroup>
        )}
        {cliList}
        {count > 1 && (
          <InsetGroup label="檢視全部登入裝置">
            <Row
              icon={MonitorSmartphone}
              label="全部登入裝置"
              value={String(count)}
              href={viewPath({ name: "all" })}
              onNavigate={() => go({ name: "all" })}
            />
          </InsetGroup>
        )}
      </>
    );

  return (
    <>
      {view.name === "all" && <PageHeader breadcrumbs={crumbs} title="全部登入裝置" />}
      <ViewTransition viewKey={viewPath(view)} depth={view.name === "all" ? 1 : 0}>
        <PageState
          status={sessions.status}
          message={sessions.status === "error" ? sessions.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton rows={3} />}
        >
          {body}
        </PageState>
      </ViewTransition>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void confirm()}
        title={
          pending?.kind === "cli"
            ? "撤銷這次 CLI 登入？"
            : pending?.kind === "all"
              ? "登出所有裝置？"
              : "登出這個裝置？"
        }
        description={
          pending?.kind === "cli" ? (
            <span className="break-all">
              「{cliSessionName(pending.session)}」的 CLI 權杖會立即失效，需要重新登入。
            </span>
          ) : pending?.kind === "all" ? (
            "包含這台和所有 CLI 登入，之後要重新登入。"
          ) : pending?.kind === "entry" && pending.entry.current ? (
            "這是目前的裝置，之後要重新登入。"
          ) : (
            "它下次操作時要重新登入。"
          )
        }
        confirmLabel={
          pending?.kind === "cli" ? "撤銷" : pending?.kind === "all" ? "全部登出" : "登出"
        }
      />
    </>
  );
}
