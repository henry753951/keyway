import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { FlowDialog, FlowFooter, useFlowDialog } from "@/components/flow-dialog";
import { InsetGroup, ToggleRow } from "@/components/inset-group";
import { Notice } from "@/components/page-layout";
import { Field, settingsInput } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { AppLink } from "@/lib/navigate";
import { nasViewPath } from "./admin-model";
import {
  nasRequestCode,
  probeNasCertificate,
  saveNasConnection,
  setNasAutomaticSync,
  type NasCertificate,
  type NasConnection,
  type NasTrustInput,
} from "./connection-client";
import {
  caProblem,
  connectFailure,
  connectSteps,
  fingerprintLines,
  normalizeDsmAddress,
  passwordProblem,
  ssoRows,
  usernameProblem,
  validityText,
  type ConnectFailure,
} from "./connection-model";
import { CopyLine } from "./copy-button";

/** Used before the server has said how to describe the account (a first connection). */
const accountAdvice =
  "請為 Keyway 另建專用的 DSM 管理員帳號，不要使用個人帳號；此帳號不要開啟兩步驟驗證。";

export type ConnectDialogProps = {
  open: boolean;
  onClose: () => void;
  /** The saved connection to edit (prefilled), or null for a first connection. */
  connection: NasConnection | null;
  /** Called once the connection is saved, before the completion step. */
  onSaved: (connection: NasConnection) => void;
};

/**
 * 連接 NAS: address → certificate → account → done, in one FlowDialog. Each dialog opening starts
 * from a clean state (prefilled from `connection` when editing); the password is never prefilled
 * because the server never returns it.
 */
export function NasConnectDialog(props: ConnectDialogProps) {
  const [instance, setInstance] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setInstance((count) => count + 1);
  }
  return <ConnectFlow key={instance} {...props} />;
}

type ConnectStepIndex = 0 | 1 | 2 | 3;

function ConnectFlow({ open, onClose, connection, onSaved }: ConnectDialogProps) {
  const ids = useId();
  const reauth = useReauth();
  const initialOrigin = connection?.origin ?? "";
  const initialUsername = connection?.username ?? "";
  const [step, setStep] = useState<ConnectStepIndex>(0);
  const [origin, setOrigin] = useState(initialOrigin);
  const [certificate, setCertificate] = useState<NasCertificate | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [trust, setTrust] = useState<NasTrustInput | null>(null);
  const [caPem, setCaPem] = useState("");
  const [serverName, setServerName] = useState("");
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState<NasConnection | null>(null);
  const [failure, setFailure] = useState<ConnectFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoSync, setAutoSync] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const dirty =
    step < 3 &&
    (origin !== initialOrigin || username !== initialUsername || password !== "" || caPem !== "");

  async function findCertificate() {
    const address = normalizeDsmAddress(origin);
    if (!address.ok) {
      setFailure({ step: "address", message: address.message });
      return;
    }
    setBusy(true);
    try {
      const found = await probeNasCertificate(address.origin);
      setOrigin(address.origin);
      setCertificate(found);
      setAdvanced(false);
      setTrust(null);
      setFailure(null);
      setStep(1);
    } catch (error) {
      setFailure({ ...connectFailure(nasRequestCode(error), "probe"), step: "address" });
      setStep(0);
    } finally {
      setBusy(false);
    }
  }

  function chooseTrust() {
    if (!certificate) return;
    if (!advanced) {
      setTrust({ mode: "pinned", sha256: certificate.sha256 });
      setFailure(null);
      setStep(2);
      return;
    }
    const problem = caProblem(caPem);
    if (problem) {
      setFailure({ step: "trust", message: problem });
      return;
    }
    setTrust({ mode: "ca", caPem, serverName: serverName.trim() || "synology" });
    setFailure(null);
    setStep(2);
  }

  async function save() {
    if (!trust) return;
    const userProblem = usernameProblem(username);
    if (userProblem)
      return setFailure({ step: "account", field: "username", message: userProblem });
    const passwordIssue = passwordProblem(password);
    if (passwordIssue)
      return setFailure({ step: "account", field: "password", message: passwordIssue });
    setBusy(true);
    try {
      const result = await reauth(() =>
        saveNasConnection({
          origin,
          username: username.trim(),
          password,
          trust,
        }),
      );
      setPassword("");
      setSaved(result);
      setAutoSync(result.automaticSync);
      setFailure(null);
      setStep(3);
      onSaved(result);
    } catch (error) {
      if (error instanceof ReauthCancelled) return;
      const code = nasRequestCode(error);
      const next = connectFailure(code, "save");
      setFailure(next);
      if (next.step === "address") setStep(0);
      if (next.step === "trust") {
        // The pinned certificate moved: look it up again before anything is trusted.
        if (code === "nas_certificate_changed") setCertificate(null);
        setStep(1);
      }
    } finally {
      setBusy(false);
    }
  }

  async function changeSync(enabled: boolean) {
    setSyncBusy(true);
    setSyncError(null);
    try {
      const result = await setNasAutomaticSync(enabled);
      setAutoSync(result.automaticSync);
    } catch (error) {
      setSyncError(connectFailure(nasRequestCode(error), "test").message);
    } finally {
      setSyncBusy(false);
    }
  }

  const forms = { address: `${ids}-address-form`, account: `${ids}-account-form` };
  const title = connection ? "重新連接 NAS" : "連接 NAS";

  return (
    <FlowDialog
      open={open}
      onClose={onClose}
      title={title}
      info="Keyway 用一個專用的 DSM 管理員帳號建立與管理 NAS 帳號。現有的 DSM 帳號不會被接手、改名或刪除。"
      description="依序填入 DSM 位址、確認憑證、輸入專用帳號。"
      steps={connectSteps}
      current={step}
      stepKey={step}
    >
      <DirtyWatch dirty={dirty} />

      {step === 0 && (
        <form
          id={forms.address}
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!busy) void findCertificate();
          }}
        >
          <Field
            id={`${ids}-origin`}
            label="DSM 位址"
            info="DSM 網頁版的網址，通常是 https://主機:5001。下一步會取得它的憑證，請你再確認指紋。"
          >
            <Input
              id={`${ids}-origin`}
              name="origin"
              className={settingsInput}
              placeholder="https://nas.local:5001"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
              aria-invalid={failure?.step === "address" || undefined}
              aria-describedby={failure?.step === "address" ? `${ids}-origin-error` : undefined}
            />
          </Field>
          {failure?.step === "address" && (
            <FieldError id={`${ids}-origin-error`}>{failure.message}</FieldError>
          )}
        </form>
      )}

      {step === 1 && (
        <div>
          {failure?.step === "trust" && (
            <Notice tone="error" className="mb-4">
              {failure.message}
            </Notice>
          )}
          {certificate ? (
            <>
              <InsetGroup
                caption="憑證"
                info="在 DSM 的 控制台 › 安全性 › 憑證 找到同一份憑證，比對下方的 SHA-256 指紋是否一致。確認後，Keyway 只信任這一份憑證。"
              >
                <li className="px-4 py-2.5">
                  <span className="block text-[13px] text-muted-foreground">發行者</span>
                  <span className="block text-[15px] break-words">{certificate.issuer}</span>
                </li>
                <li className="px-4 py-2.5">
                  <span className="block text-[13px] text-muted-foreground">主體</span>
                  <span className="block text-[15px] break-words">{certificate.subject}</span>
                </li>
                <li className="px-4 py-2.5">
                  <span className="block text-[13px] text-muted-foreground">有效期</span>
                  <span className="block text-[15px]">
                    {validityText(certificate.validFrom, certificate.validTo)}
                  </span>
                </li>
              </InsetGroup>

              <InsetGroup caption="SHA-256 指紋">
                <li className="px-4 py-3">
                  <p
                    className="font-mono text-[15px] leading-7 tracking-wide break-all"
                    aria-label={`SHA-256 指紋：${fingerprintLines(certificate.sha256)
                      .flat()
                      .join(" ")}`}
                  >
                    {fingerprintLines(certificate.sha256).map((line) => (
                      <span key={line.join("")} className="block">
                        {line.join("  ")}
                      </span>
                    ))}
                  </p>
                </li>
              </InsetGroup>

              {advanced && (
                <div className="flex flex-col gap-5">
                  <Field
                    id={`${ids}-ca`}
                    label="CA 憑證（PEM）"
                    info="簽發 DSM 憑證的 CA 憑證，PEM 格式，以 -----BEGIN CERTIFICATE----- 開頭。這個方式會驗證完整的憑證鏈。"
                  >
                    <Textarea
                      id={`${ids}-ca`}
                      className="min-h-32 rounded-xl bg-card font-mono text-[13px]"
                      spellCheck={false}
                      value={caPem}
                      onChange={(event) => setCaPem(event.target.value)}
                      placeholder="-----BEGIN CERTIFICATE-----"
                    />
                  </Field>
                  <Field
                    id={`${ids}-server-name`}
                    label="憑證名稱"
                    info="DSM 預設憑證的名稱是 synology。若你的憑證用其他名稱，請填憑證上的名稱。"
                  >
                    <Input
                      id={`${ids}-server-name`}
                      className={settingsInput}
                      placeholder="synology"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={serverName}
                      onChange={(event) => setServerName(event.target.value)}
                    />
                  </Field>
                </div>
              )}
            </>
          ) : (
            <p className="text-[15px] text-muted-foreground">請再檢查一次憑證，確認後才會信任。</p>
          )}
        </div>
      )}

      {step === 2 && (
        <form
          id={forms.account}
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!busy) void save();
          }}
          className="flex flex-col gap-5"
        >
          {failure?.step === "account" && !failure.field && (
            <Notice tone="error">{failure.message}</Notice>
          )}
          <Field id={`${ids}-username`} label="DSM 帳號">
            <Input
              id={`${ids}-username`}
              name="username"
              className={settingsInput}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              aria-invalid={failure?.field === "username" || undefined}
              aria-describedby={failure?.field === "username" ? `${ids}-username-error` : undefined}
            />
            {failure?.field === "username" && (
              <FieldError id={`${ids}-username-error`}>{failure.message}</FieldError>
            )}
          </Field>
          <Field id={`${ids}-password`} label="DSM 密碼">
            <Input
              id={`${ids}-password`}
              name="password"
              type="password"
              className={settingsInput}
              autoComplete="new-password"
              placeholder="16 個字元以上"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={failure?.field === "password" || undefined}
              aria-describedby={failure?.field === "password" ? `${ids}-password-error` : undefined}
            />
            {failure?.field === "password" && (
              <FieldError id={`${ids}-password-error`}>{failure.message}</FieldError>
            )}
          </Field>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {connection?.accountAdvice ?? accountAdvice}
          </p>
        </form>
      )}

      {step === 3 && saved && (
        <div className="flex flex-col gap-7">
          <Notice tone="success">已連接 {saved.origin}</Notice>
          <InsetGroup caption="自動同步">
            <ToggleRow
              label="自動同步"
              checked={autoSync}
              busy={syncBusy}
              onChange={(enabled) => void changeSync(enabled)}
            />
          </InsetGroup>
          {syncError && <Notice tone="error">{syncError}</Notice>}
          <InsetGroup
            caption="DSM 單一登入"
            footnote={
              <AppLink
                href={nasViewPath({ name: "sso" })}
                onNavigate={onClose}
                className="font-medium text-link underline-offset-4 hover:underline"
              >
                查看 DSM 設定步驟
              </AppLink>
            }
          >
            {ssoRows(saved.sso).map((row) => (
              <CopyLine key={row.label} label={row.label} value={row.value} />
            ))}
          </InsetGroup>
        </div>
      )}

      {step === 0 && (
        <FlowFooter>
          <Button type="submit" form={forms.address} pending={busy}>
            下一步
          </Button>
        </FlowFooter>
      )}
      {step === 1 && (
        <FlowFooter>
          <Button variant="ghost" onClick={() => setStep(0)}>
            上一步
          </Button>
          {certificate ? (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setAdvanced((value) => !value);
                  setFailure(null);
                }}
              >
                {advanced ? "改用指紋確認" : "改用 CA 憑證"}
              </Button>
              <Button onClick={chooseTrust}>{advanced ? "下一步" : "信任此憑證"}</Button>
            </>
          ) : (
            <Button pending={busy} onClick={() => void findCertificate()}>
              重新檢查憑證
            </Button>
          )}
        </FlowFooter>
      )}
      {step === 2 && (
        <FlowFooter>
          <Button variant="ghost" onClick={() => setStep(1)}>
            上一步
          </Button>
          <Button type="submit" form={forms.account} pending={busy}>
            連接
          </Button>
        </FlowFooter>
      )}
      {step === 3 && (
        <FlowFooter>
          <Button onClick={onClose}>完成</Button>
        </FlowFooter>
      )}
    </FlowDialog>
  );
}

/** Tells the dialog's unsaved-input guard whether closing would lose typed input. */
function DirtyWatch({ dirty }: { dirty: boolean }) {
  const flow = useFlowDialog();
  useEffect(() => {
    flow?.setDirty(dirty);
  }, [flow, dirty]);
  return null;
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 text-[13px] leading-snug text-destructive">
      {children}
    </p>
  );
}
