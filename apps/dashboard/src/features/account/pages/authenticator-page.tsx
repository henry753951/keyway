import { Button } from "@/components/ui/button";
import { rewriteUrl } from "@/lib/navigation/history";
import { KeyRound, RefreshCw, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { disableTotp, getMfaStatus, regenerateRecoveryCodes, startTotpSetup } from "@/api/client";
import type { TotpSetup } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { Notice, PageHeader } from "@/components/page-layout";
import { InsetGroup, Row } from "@/components/inset-group";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatShortDate } from "@/lib/format-date";
import { RecoveryCodesStep, StepSlide, TotpSetupFlow } from "../components/totp-setup";

type Step =
  | { name: "status" }
  | { name: "setup"; setup: TotpSetup }
  | { name: "codes"; codes: string[] };

const order = { status: 0, setup: 1, codes: 1 } as const;

/**
 * The authenticator (TOTP) as a second step after email or GitHub / Discord sign-in,
 * with its recovery codes. Setup runs as three short steps that slide forward.
 */
export function AuthenticatorPage({
  recovery = false,
  startSetup = false,
  onCancelSetup,
  onRecovered,
}: {
  recovery?: boolean;
  startSetup?: boolean;
  onCancelSetup?: () => void;
  onRecovered?: () => Promise<void>;
} = {}) {
  const [status, reload] = useResource(getMfaStatus, ["account", "mfa"]);
  const [step, setStep] = useState<Step>({ name: "status" });
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<"disable" | "regenerate" | null>(null);
  const reauth = useReauth();
  // `?setup=1` (帳號安全 › 概覽 「設定」): start the setup at once, once.
  const autoStart = useRef(
    startSetup || new URLSearchParams(window.location.search).get("setup") === "1",
  );
  useEffect(() => {
    if (!autoStart.current || status.status !== "ready") return;
    autoStart.current = false;
    const url = new URL(window.location.href);
    url.searchParams.delete("setup");
    rewriteUrl(url.pathname + url.search);
    if (status.value.available && !status.value.totpEnabled) void begin();
    // `begin` reads the latest state when it runs; this runs once, when the status arrives.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [status.status]);

  function go(next: Step) {
    setDirection(order[next.name] >= order[step.name] ? 1 : -1);
    setError("");
    setStep(next);
  }

  async function begin() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      go({ name: "setup", setup: await reauth(startTotpSetup) });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法開始設定。"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (confirming === "disable") {
        await reauth(disableTotp);
        reload();
        toast.success("已停用驗證器");
      } else {
        go({ name: "codes", codes: await reauth(regenerateRecoveryCodes) });
        reload();
      }
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法完成，請稍後再試。"));
    } finally {
      setConfirming(null);
      setBusy(false);
    }
  }

  let body: ReactNode;
  if (status.status !== "ready")
    body = (
      <PageState
        status={status.status}
        message={status.status === "error" ? status.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={2} />}
      />
    );
  else if (step.name === "setup")
    body = (
      <TotpSetupFlow
        setup={step.setup}
        onCancel={onCancelSetup ?? (() => go({ name: "status" }))}
        onConfirmed={() => {
          if (!recovery) reload();
        }}
        onFinished={() => {
          if (recovery && onRecovered)
            void onRecovered().catch((failure: unknown) =>
              toast.error(errorMessage(failure, "暫時無法登出，請再試一次。")),
            );
          else go({ name: "status" });
        }}
        finishLabel={recovery ? "我已保存，重新登入" : "我已妥善保存"}
      />
    );
  else if (step.name === "codes")
    body = (
      <RecoveryCodesStep
        codes={step.codes}
        finishLabel="我已妥善保存"
        onFinished={() => go({ name: "status" })}
      />
    );
  else if (!status.value.available)
    body = <Notice tone="info">驗證器暫時無法使用，請聯絡管理員。</Notice>;
  else if (!status.value.totpEnabled)
    body = (
      <>
        <InsetGroup
          label="驗證器"
          footnote="用 Email 或 GitHub／Discord 登入時，再輸入一次代碼；Passkey 登入不受影響。"
        >
          <Row icon={Smartphone} label="驗證器" value="未開啟" />
          <Row
            icon={ShieldCheck}
            label="設定驗證器"
            action
            busy={busy}
            onClick={() => void begin()}
          />
        </InsetGroup>
        {error && <Notice tone="error">{error}</Notice>}
      </>
    );
  else {
    const left = status.value.recoveryCodesRemaining;
    body = (
      <>
        <InsetGroup
          label="驗證器"
          footnote={
            status.value.confirmedAt
              ? `${formatShortDate(status.value.confirmedAt)} 開啟`
              : undefined
          }
        >
          <Row icon={Smartphone} label="驗證器" value="已開啟" tone="good" />
        </InsetGroup>
        <InsetGroup
          caption="復原碼"
          info="手機遺失時，用一組復原碼代替驗證器的代碼。每組只能用一次。"
          footnote={left <= 3 ? "快用完了，重新產生一組。" : undefined}
        >
          <Row
            icon={KeyRound}
            label="剩餘"
            value={`${left} 組`}
            tone={left <= 3 ? "warn" : "default"}
          />
          <Row
            icon={RefreshCw}
            label="重新產生復原碼"
            action
            onClick={() => setConfirming("regenerate")}
          />
        </InsetGroup>
        {error && (
          <Notice tone="error" className="mb-7">
            {error}
          </Notice>
        )}
        <InsetGroup label="停用">
          <Row
            icon={ShieldOff}
            label="停用驗證器"
            destructive
            onClick={() => setConfirming("disable")}
          />
        </InsetGroup>
      </>
    );
  }

  return (
    <>
      {/* The recovery screen stands alone; in 帳號安全 the section header names the page. */}
      {recovery && <PageHeader title="驗證器與復原碼" />}
      {recovery && step.name === "status" && onCancelSetup && (
        <Button variant="ghost" onClick={onCancelSetup}>
          返回
        </Button>
      )}
      <StepSlide stepKey={step.name} direction={direction}>
        {body}
      </StepSlide>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        destructive={confirming === "disable"}
        busy={busy}
        onConfirm={() => void confirmAction()}
        title={confirming === "disable" ? "停用驗證器？" : "重新產生復原碼？"}
        description={
          confirming === "disable" ? "登入只剩第一步，復原碼也會失效。" : "舊的會全部失效。"
        }
        confirmLabel={confirming === "disable" ? "停用" : "重新產生"}
      />
    </>
  );
}
