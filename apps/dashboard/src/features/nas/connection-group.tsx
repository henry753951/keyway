import { KeyRound, Link2, Pencil, RefreshCw, Server, ShieldCheck, Unplug } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { InsetGroup, Row, ToggleRow } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { Notice } from "@/components/page-layout";
import { ListSkeleton } from "@/components/skeletons";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import {
  disconnectNasConnection,
  getNasConnection,
  nasRequestCode,
  setNasAutomaticSync,
  testNasConnection,
  type NasConnection,
} from "./connection-client";
import {
  connectionProblemText,
  fingerprintLines,
  nasErrorMessage,
  shortFingerprint,
} from "./connection-model";
import { NasConnectDialog } from "./connect-dialog";

/**
 * 連線, the first group of the 設定 tab. Not connected: one action. Connected: the summary, the
 * automatic sync switch, 測試連線 and 中斷連線. Set by the server environment: the same summary,
 * read-only, with the one footnote that says so.
 */
export function NasConnectionGroup({ onChange }: { onChange: () => void }) {
  const [resource, reload] = useResource(getNasConnection, ["nas", "connection"], true, true);
  const reauth = useReauth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const connection = resource.status === "ready" ? resource.value : null;
  const refreshAll = () => {
    reload();
    onChange();
  };

  async function test() {
    setTesting(true);
    setTestOk(false);
    setTestError(null);
    try {
      await testNasConnection();
      setTestOk(true);
    } catch (error) {
      setTestError(nasErrorMessage(nasRequestCode(error)));
    } finally {
      setTesting(false);
    }
  }

  async function changeSync(enabled: boolean) {
    setSyncing(true);
    try {
      await setNasAutomaticSync(enabled);
      refreshAll();
    } catch (error) {
      toast.error(nasErrorMessage(nasRequestCode(error)));
    } finally {
      setSyncing(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await reauth(() => disconnectNasConnection());
      setDisconnectOpen(false);
      toast.success("已中斷 NAS 連線，NAS 上的帳號與檔案保留");
      refreshAll();
    } catch (error) {
      if (!(error instanceof ReauthCancelled)) toast.error(nasErrorMessage(nasRequestCode(error)));
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <>
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={3} />}
      >
        {connection && (
          <>
            {connection.problem && (
              <Notice tone="warning" className="mb-5">
                {connectionProblemText[connection.problem]}
              </Notice>
            )}
            {connection.source === "none" ? (
              <InsetGroup caption="連線">
                <Row
                  icon={Link2}
                  label="連接 NAS"
                  detail="填入 DSM 位址與專用帳號，確認憑證後連接。"
                  action
                  onClick={() => setDialogOpen(true)}
                />
              </InsetGroup>
            ) : (
              <Connected
                connection={connection}
                testing={testing}
                testOk={testOk}
                testError={testError}
                syncing={syncing}
                onTest={() => void test()}
                onSync={(enabled) => void changeSync(enabled)}
                onEdit={() => setDialogOpen(true)}
                onDisconnect={() => setDisconnectOpen(true)}
              />
            )}
          </>
        )}
      </PageState>

      <NasConnectDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        connection={connection?.source === "database" ? connection : null}
        onSaved={refreshAll}
      />
      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title="中斷 NAS 連線？"
        description="Keyway 會停止自動同步與 NAS 登入。NAS 上的帳號與檔案會保留，之後可以重新連接。"
        confirmLabel="中斷連線"
        destructive
        busy={disconnecting}
        onConfirm={() => void disconnect()}
      />
    </>
  );
}

function Connected({
  connection,
  testing,
  testOk,
  testError,
  syncing,
  onTest,
  onSync,
  onEdit,
  onDisconnect,
}: {
  connection: NasConnection;
  testing: boolean;
  testOk: boolean;
  testError: string | null;
  syncing: boolean;
  onTest: () => void;
  onSync: (enabled: boolean) => void;
  onEdit: () => void;
  onDisconnect: () => void;
}) {
  const managed = connection.source === "env";
  const fingerprint = shortFingerprint(connection.trust?.sha256 ?? null);
  const certificate = (
    <>
      憑證
      {connection.trust?.sha256 && (
        <InfoTip label="憑證">
          <span className="block font-mono text-[12px] leading-6">
            {fingerprintLines(connection.trust.sha256).map((line) => (
              <span key={line.join("")} className="block">
                {line.join("  ")}
              </span>
            ))}
          </span>
          {connection.trust.subject && (
            <span className="mt-1.5 block break-words">{connection.trust.subject}</span>
          )}
          {connection.trust.issuer && (
            <span className="block break-words text-muted-foreground">
              {connection.trust.issuer}
            </span>
          )}
        </InfoTip>
      )}
    </>
  );
  const certificateValue = fingerprint ?? (connection.trust?.mode === "ca" ? "CA 憑證" : "—");

  return (
    <>
      <InsetGroup caption="連線" footnote={managed ? "由環境變數設定" : undefined}>
        <Row icon={Server} label="位址" value={connection.origin ?? "—"} />
        <Row icon={KeyRound} label="帳號" value={connection.username ?? "—"} />
        <Row icon={ShieldCheck} label={certificate} value={certificateValue} />
        {managed ? (
          <Row
            icon={RefreshCw}
            label="自動同步"
            value={connection.automaticSync ? "已開啟" : "未開啟"}
          />
        ) : (
          <ToggleRow
            icon={RefreshCw}
            label="自動同步"
            checked={connection.automaticSync}
            busy={syncing}
            onChange={onSync}
          />
        )}
        <Row
          icon={Link2}
          label="測試連線"
          value={testing ? undefined : testOk ? "正常" : undefined}
          busy={testing}
          onClick={onTest}
        />
        {!managed && (
          <>
            <Row icon={Pencil} label="編輯連線" chevron onClick={onEdit} />
            <Row icon={Unplug} label="中斷連線" destructive onClick={onDisconnect} />
          </>
        )}
      </InsetGroup>
      {testError && (
        <Notice tone="error" className="mt-3">
          {testError}
        </Notice>
      )}
    </>
  );
}
