import {
  CalendarClock,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  PencilLine,
  RefreshCw,
  ShieldOff,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row } from "@/components/inset-group";
import { EmptyState, Notice } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { SaveBar } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { saveTextFile } from "@/lib/save-file";
import { formatShortDate } from "@/lib/format-date";
import {
  changeCredential,
  getSso,
  revealSecret,
  saveSso,
  type SsoSettings,
  type SsoView,
} from "../sso-client";
import { CopyRow } from "./app-shared";
import {
  initialSettings,
  normalizedSettings,
  settingsComplete,
  SsoSettingsForm,
} from "./sso-settings-form";

function download(value: string, name: string, type: string) {
  saveTextFile(name, value, type).catch(() => toast.error("無法儲存檔案，請改用複製。"));
}

/**
 * SSO for one app, as two pages: what to copy into the other application (with the secret
 * behind re-verification), and the connection settings themselves (`editing`). The page
 * around it gives the title; `back` runs after the settings are saved.
 */
export function SsoPage({
  app,
  editing,
  back,
  goEdit,
  onChange,
  onBusyChange,
}: {
  app: AdminApp;
  editing: boolean;
  back: () => void;
  goEdit: () => void;
  onChange: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const reauth = useReauth();
  const [view, setView] = useState<SsoView | null>(null);
  const [draft, setDraft] = useState<SsoSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"rotate" | "revoke" | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const secretRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void getSso(app.id, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setView(value);
        setDraft(value.settings ?? initialSettings(app.type === "SAML" ? "SAML" : "OIDC"));
        setError("");
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(errorMessage(cause, "讀不到 SSO 設定，請重新載入。"));
      });
    return () => {
      controller.abort();
      secretRequest.current?.abort();
    };
  }, [app.id, app.type, revision]);
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  // The secret disappears after a minute, or as soon as the window loses focus.
  useEffect(() => {
    const hide = () => {
      secretRequest.current?.abort();
      setSecret(null);
    };
    const visibility = () => {
      if (document.hidden) hide();
    };
    const timeout = secret ? setTimeout(hide, 60_000) : undefined;
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [secret]);

  async function run(action: () => Promise<SsoView>, done: string) {
    setBusy(true);
    secretRequest.current?.abort();
    setSecret(null);
    const controller = lifetime.current;
    try {
      const updated = await reauth(() => {
        if (controller?.signal.aborted) throw new ReauthCancelled();
        return action();
      });
      if (controller?.signal.aborted) return false;
      setView(updated);
      setDraft(updated.settings);
      setConfirm(null);
      setError("");
      onChange();
      toast.success(done);
      return true;
    } catch (cause) {
      if (!(cause instanceof ReauthCancelled) && !controller?.signal.aborted)
        setError(errorMessage(cause, "SSO 設定沒有更新，請再試一次。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function showSecret() {
    if (!view) return;
    const owner = lifetime.current;
    setBusy(true);
    try {
      const value = await reauth(() => {
        if (owner?.signal.aborted) throw new ReauthCancelled();
        // Passkey verification may blur the window. Use a fresh controller on the retry.
        const controller = new AbortController();
        secretRequest.current?.abort();
        secretRequest.current = controller;
        return revealSecret(app.id, view.version, controller.signal);
      });
      if (
        !owner?.signal.aborted &&
        !secretRequest.current?.signal.aborted &&
        !document.hidden &&
        document.hasFocus()
      )
        setSecret(value);
    } catch (cause) {
      if (
        !owner?.signal.aborted &&
        !secretRequest.current?.signal.aborted &&
        !(cause instanceof ReauthCancelled)
      )
        setError(errorMessage(cause, "看不到 secret，請再試一次。"));
    } finally {
      setBusy(false);
    }
  }

  const errorBox = error && (
    <Notice
      tone="error"
      className="mb-6"
      action={
        <Button
          variant="outline"
          className="rounded-full"
          disabled={busy}
          onClick={() => {
            setSecret(null);
            setRevision((value) => value + 1);
          }}
        >
          重新載入
        </Button>
      }
    >
      {error}
    </Notice>
  );
  const loading = !view && !error && (
    <PageState
      status="loading"
      onRetry={() => setRevision((value) => value + 1)}
      skeleton={<ListSkeleton rows={3} />}
    />
  );

  if (editing)
    return (
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!view || !draft) return;
          if (
            await run(
              () => saveSso(app.id, view.version, normalizedSettings(draft)),
              "已儲存接入設定",
            )
          )
            back();
        }}
      >
        {errorBox}
        {loading}
        {view && !view.available && (
          <Notice tone="warning" className="mb-6">
            伺服器還沒設定這個協定，暫時不能儲存。
          </Notice>
        )}
        {view?.source === "deployment" && (
          <Notice className="mb-6">目前沿用部署設定；儲存後改由這裡管理。</Notice>
        )}
        {draft && <SsoSettingsForm value={draft} onChange={setDraft} disabled={busy} />}
        <SaveBar
          label="儲存"
          busy={busy}
          disabled={
            !view?.available ||
            !draft ||
            !settingsComplete(draft) ||
            // Unchanged settings only need saving to take them over from the deployment.
            (view.source === "database" &&
              JSON.stringify(normalizedSettings(draft)) === JSON.stringify(view.settings))
          }
        />
      </form>
    );

  const settings = view?.settings ?? null;
  return (
    <>
      {errorBox}
      {loading}
      {view && (
        <>
          {view.revoked && (
            <Notice tone="warning" className="mb-6">
              憑證已撤銷，應用已停用。重新產生並更新應用後再啟用。
            </Notice>
          )}
          {!view.available && (
            <Notice tone="warning" className="mb-6">
              伺服器還沒設定這個協定，暫時不能變更。
            </Notice>
          )}

          {!settings ? (
            <EmptyState
              icon={<PencilLine />}
              title={app.type === "OIDC" ? "還沒填回呼網址" : "還沒匯入 SP metadata"}
              action={
                <Button className="rounded-full" disabled={!view.available} onClick={goEdit}>
                  開始設定
                </Button>
              }
            />
          ) : settings.type === "OIDC" ? (
            <>
              <InsetGroup caption="填入目的應用" info="只影響這個應用的登入。">
                <CopyRow label="Issuer" value={view.issuer} />
                <CopyRow label="Discovery URL" value={view.discoveryUrl} />
                <CopyRow label="Client ID" value={view.clientId} />
                <CopyRow label="Redirect URI" value={settings.redirectUris.join("\n")} />
              </InsetGroup>
              <InsetGroup
                caption="Client secret"
                info="查看要重新驗證並留下稽核紀錄；60 秒或離開視窗後自動隱藏。"
              >
                {view.hasSecret ? (
                  <>
                    {secret !== null && <CopyRow label="Client secret" value={secret} />}
                    <Row
                      icon={secret === null ? Eye : EyeOff}
                      label={secret === null ? "驗證並查看" : "隱藏"}
                      action
                      busy={busy}
                      onClick={secret === null ? () => void showSecret() : () => setSecret(null)}
                    />
                  </>
                ) : (
                  <Row
                    icon={KeyRound}
                    label="Client secret"
                    value={view.revoked ? "已撤銷" : "公開 client 不用"}
                  />
                )}
              </InsetGroup>
              <InsetGroup
                caption="其他參數"
                info="目的應用須支援 Authorization Code 與 PKCE S256。"
              >
                <CopyRow label="JWKS URL" value={view.jwksUrl} />
                <CopyRow label="Client 驗證方式" value={settings.authMethod} />
                <CopyRow label="Scopes" value={settings.scopes.join(" ")} />
                <CopyRow label="ID token 簽章" value={settings.signingAlgorithm} />
                <CopyRow label="帳號欄位" value="preferred_username" />
                {!!settings.postLogoutRedirectUris.length && (
                  <CopyRow
                    label="登出回呼網址"
                    value={settings.postLogoutRedirectUris.join("\n")}
                  />
                )}
              </InsetGroup>
            </>
          ) : (
            <>
              <InsetGroup caption="填入目的應用" info="只影響這個應用的登入。">
                <CopyRow label="IdP Entity ID" value={view.entityId} />
                <CopyRow label="SSO URL（HTTP-Redirect）" value={view.ssoUrl} />
                <CopyRow label="IdP Metadata URL" value={view.metadataUrl} />
                <CopyRow label="NameID" value={settings.nameId} />
              </InsetGroup>
              <InsetGroup
                caption="簽章憑證"
                info="SAML 用公開憑證建立信任，不用 client secret；IdP 私鑰留在伺服器，無法下載。"
              >
                <CopyRow label="SHA-256 指紋" value={view.certificateFingerprint} />
                {view.certificateExpiresAt && (
                  <Row
                    icon={CalendarClock}
                    label="到期"
                    value={formatShortDate(view.certificateExpiresAt)}
                  />
                )}
                {view.certificatePem && (
                  <Row
                    icon={Download}
                    label="下載公開憑證"
                    action
                    onClick={() =>
                      download(
                        view.certificatePem!,
                        `${app.slug}-idp.pem`,
                        "application/x-pem-file",
                      )
                    }
                  />
                )}
                {view.metadataXml && (
                  <Row
                    icon={Download}
                    label="下載 IdP metadata"
                    action
                    onClick={() =>
                      download(
                        view.metadataXml!,
                        `${app.slug}-idp-metadata.xml`,
                        "application/samlmetadata+xml",
                      )
                    }
                  />
                )}
              </InsetGroup>
            </>
          )}

          {settings && (
            <>
              <InsetGroup label="設定">
                <Row
                  icon={PencilLine}
                  label="接入設定"
                  value={settings.type}
                  chevron
                  disabled={busy}
                  onClick={() => {
                    setSecret(null);
                    goEdit();
                  }}
                />
              </InsetGroup>
              <InsetGroup caption="憑證">
                {(settings.type === "SAML" || settings.authMethod !== "none") && (
                  <Row
                    icon={RefreshCw}
                    label={app.type === "OIDC" ? "重新產生 secret" : "重新產生簽章憑證"}
                    action
                    disabled={busy || !view.available}
                    onClick={() => setConfirm("rotate")}
                  />
                )}
                <Row
                  icon={ShieldOff}
                  label="撤銷登入憑證"
                  destructive
                  disabled={busy || view.revoked || !view.available}
                  onClick={() => setConfirm("revoke")}
                />
              </InsetGroup>
            </>
          )}

          <ConfirmDialog
            open={confirm !== null}
            onOpenChange={(open) => !open && setConfirm(null)}
            busy={busy}
            destructive
            title={confirm === "revoke" ? "撤銷這個應用的登入憑證？" : "重新產生憑證？"}
            description={
              confirm === "revoke"
                ? "新的登入立即停止，應用也會停用。帳號與資料不會刪除。"
                : app.type === "OIDC"
                  ? "舊 secret 立即失效，記得把新的填入目的應用。"
                  : "舊憑證立即停用，記得把新的公開憑證填入目的應用。"
            }
            confirmLabel={confirm === "revoke" ? "撤銷" : "重新產生"}
            onConfirm={() => {
              if (confirm)
                void run(
                  () => changeCredential(app.id, view.version, confirm),
                  confirm === "revoke" ? "已撤銷" : "已重新產生",
                );
            }}
          />
        </>
      )}
    </>
  );
}
