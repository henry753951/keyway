import { ArrowUpRight, Plus, Power, RotateCcw } from "lucide-react";
import { Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
} from "@/api/client";
import { InsetGroup, Row, ToggleRow } from "@/components/inset-group";
import { DataState } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { errorMessage } from "@/lib/errors";
import { roleText } from "@/lib/roles";
import { NasConnectionGroup } from "./connection-group";
import { nasViewPath } from "./admin-model";
import type { NasOverview } from "./client";

const tierLabel = { MEMBER: "NAS 一般成員", ADMIN: "NAS 管理員" } as const;
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** What is set once for all of NAS: the connection, single sign-on and the group mapping. */
export function NasSettingsView({
  data,
  goSso,
  reload,
}: {
  data: NasOverview;
  goSso: () => void;
  reload: () => void;
}) {
  return (
    <>
      <NasConnectionGroup onChange={reload} />
      <NasSsoGroup data={data} goSso={goSso} reload={reload} />
      <InsetGroup caption="群組" footnote="只套用到 Keyway 建立的帳號。已綁定帳號保留原群組。">
        {data.groups.map((row) => (
          <Row
            key={row.tier}
            icon={row.tier === "ADMIN" ? ShieldCheck : UsersRound}
            label={tierLabel[row.tier]}
            detail={<span className="font-mono">{row.groups.join(" + ")}</span>}
            value={`${row.accounts} 個帳號`}
          />
        ))}
      </InsetGroup>
    </>
  );
}

/**
 * The NAS app: set up once from here; it then appears in the app list for NAS account holders.
 * Deleted from the app directory, the same step recreates it (with a new client secret).
 */
function NasSsoGroup({
  data,
  goSso,
  reload,
}: {
  data: NasOverview;
  goSso: () => void;
  reload: () => void;
}) {
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  const dsmUrl = data.dsmUrl;
  const missing = data.ssoMissing;
  const deleted = !data.app && data.appDeletedAt !== null;
  async function setUp() {
    if (!dsmUrl) return;
    setBusy(true);
    try {
      await reauth(() =>
        createApplication({
          slug: "nas",
          name: "NAS",
          description: "Synology DSM",
          category: DEFAULT_CATEGORY,
          type: "OIDC",
          url: dsmUrl,
          oidcClientId: data.clientId,
          roles: ["member", "admin"],
          directoryRoles: ["member", "admin"],
          protocolSettings: {
            type: "OIDC",
            redirectUris: [dsmUrl],
            postLogoutRedirectUris: [],
            authMethod: "client_secret_basic",
            // What DSM accepts: RS256 ID tokens, and no PKCE in its authorization request.
            signingAlgorithm: "RS256",
            scopes: ["openid", "profile", "email"],
            pkceRequired: false,
          },
        }),
      );
      toast.success(
        deleted
          ? "已重新建立 NAS 登入，把新的 Client secret 填回 DSM 後再啟用"
          : "已建立 NAS 單一登入，確認設定後再啟用",
      );
      reload();
      goSso();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(
          errorMessage(
            failure,
            deleted
              ? "暫時無法重新建立 NAS 登入，請稍後再試。"
              : "暫時無法建立 NAS 單一登入，請稍後再試。",
          ),
        );
    } finally {
      setBusy(false);
    }
  }
  async function toggle(enabled: boolean) {
    if (!data.app) return;
    setBusy(true);
    try {
      await (enabled ? enableApplication(data.app.id) : disableApplication(data.app.id));
      toast.success(enabled ? "NAS 已出現在帳號持有人的應用列表" : "已停用 NAS 單一登入");
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法更新，請稍後再試。"));
    } finally {
      reload();
      setBusy(false);
    }
  }
  return (
    <InsetGroup
      caption="單一登入"
      info={data.app ? "啟用後，NAS 出現在有 NAS 帳號者的應用列表。" : undefined}
      footnote={
        deleted ? "重新建立會產生新的 Client secret：到「設定與憑證」複製，填回 DSM。" : undefined
      }
    >
      {dsmUrl ? (
        <Row icon={ArrowUpRight} label="DSM" value={hostOf(dsmUrl)} href={dsmUrl} external />
      ) : (
        <Row icon={ArrowUpRight} label="DSM" value="未設定" tone="muted" />
      )}
      {data.app ? (
        <>
          <ToggleRow
            icon={Power}
            label="啟用"
            checked={data.app.enabled}
            busy={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
          <Row
            icon={UsersRound}
            label="誰能登入"
            value={roleText(data.app.roles.map((role) => role.key))}
          />
          <Row
            icon={Settings2}
            label="設定與憑證"
            value={<code className="font-mono text-[14px]">{data.clientId}</code>}
            href={nasViewPath({ name: "sso" })}
            onNavigate={goSso}
          />
        </>
      ) : (
        <Row
          icon={deleted ? RotateCcw : Plus}
          label={deleted ? "重新建立 NAS 登入" : "設定 NAS 單一登入"}
          detail={
            missing.length
              ? "伺服器尚未完成 NAS 單一登入的設定，請系統管理員確認"
              : deleted
                ? "已從應用目錄刪除，NAS 目前無法用 Keyway 登入"
                : undefined
          }
          action
          busy={busy}
          disabled={missing.length > 0}
          onClick={() => void setUp()}
        />
      )}
    </InsetGroup>
  );
}

/** The existing SSO pages, for the NAS app. */
export function NasSso({
  appId,
  editing,
  back,
  goEdit,
  onChange,
}: {
  appId: string;
  editing: boolean;
  back: () => void;
  goEdit: () => void;
  onChange: () => void;
}) {
  const [apps, reload] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [, setBusy] = useState(false);
  const onBusyChange = useCallback((value: boolean) => setBusy(value), []);
  if (apps.status !== "ready")
    return (
      <DataState
        status={apps.status}
        message={apps.status === "error" ? apps.message : undefined}
        onRetry={reload}
      />
    );
  const app = apps.value.find((item) => item.id === appId);
  if (!app) return <NasMissing text="找不到 NAS 應用" back={back} />;
  return (
    <SsoPage
      app={{ ...app, name: "NAS" }}
      editing={editing}
      back={back}
      goEdit={goEdit}
      onChange={onChange}
      onBusyChange={onBusyChange}
    />
  );
}

export function NasMissing({ text, back }: { text: string; back: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <p className="mb-5 font-medium">{text}</p>
      <Button variant="outline" className="rounded-full" onClick={back}>
        回到 NAS
      </Button>
    </div>
  );
}
