import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { confirmTotp } from "@/api/client";
import type { TotpSetup } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { OtpInput } from "@/features/auth/components/otp-input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { RecoveryCodes } from "./recovery-codes";

/** The key in groups of four, easier to type into an authenticator by hand. */
const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

export function StepHeading({
  index,
  title,
  children,
}: {
  index?: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-5">
      {index !== undefined && (
        <p className="mb-1 font-mono text-[11px] tracking-[0.12em] text-muted-foreground">
          步驟 {index} / 3
        </p>
      )}
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="mt-1 text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

/** Slides each step in from the side it was reached from; a fade only with reduced motion. */
export function StepSlide({
  stepKey,
  direction,
  children,
}: {
  stepKey: string;
  direction: number;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false} custom={direction}>
      <m.div
        key={stepKey}
        custom={direction}
        initial={reduced ? false : { opacity: 0, x: 20 * direction }}
        animate={{ opacity: 1, x: 0 }}
        exit={
          reduced ? undefined : { opacity: 0, x: -20 * direction, transition: { duration: 0.12 } }
        }
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </m.div>
    </AnimatePresence>
  );
}

export function RecoveryCodesStep({
  codes,
  index,
  finishLabel,
  onFinished,
}: {
  codes: string[];
  index?: number;
  finishLabel: string;
  onFinished: () => void;
}) {
  return (
    <>
      <StepHeading index={index} title="保存復原碼">
        只會顯示這一次，每組用一次。
      </StepHeading>
      <RecoveryCodes codes={codes} />
      <Button className="mt-5 w-full rounded-full sm:w-auto" onClick={onFinished}>
        {finishLabel}
      </Button>
    </>
  );
}

type Step = "scan" | "verify" | "codes";
const order: Record<Step, number> = { scan: 0, verify: 1, codes: 2 };

/**
 * Adding the authenticator once setup has started: scan, confirm a code, then save the
 * recovery codes. Used by the authenticator page and the first-sign-in guide.
 */
export function TotpSetupFlow({
  setup,
  onCancel,
  onConfirmed,
  onFinished,
  finishLabel,
}: {
  setup: TotpSetup;
  onCancel: () => void;
  /** The authenticator is on; the recovery codes are still on screen. */
  onConfirmed?: () => void;
  onFinished: () => void;
  finishLabel: string;
}) {
  const [step, setStep] = useState<Step>("scan");
  const [direction, setDirection] = useState(1);
  const [codes, setCodes] = useState<string[]>([]);
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();

  function go(next: Step) {
    setDirection(order[next] >= order[step] ? 1 : -1);
    setError("");
    setStep(next);
  }

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(setup.uri, {
      margin: 1,
      width: 440,
      color: { dark: "#16181d", light: "#ffffff" },
    })
      .then((url) => alive && setQr(url))
      .catch(() => alive && setQr(""));
    return () => {
      alive = false;
    };
  }, [setup.uri]);

  async function verify() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setCodes(await reauth(() => confirmTotp(code)));
      setCode("");
      go("codes");
      onConfirmed?.();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "代碼不對，請輸入最新的一組。"));
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(setup.secret);
      toast.success("已複製設定金鑰。");
    } catch {
      toast.error("無法複製，請手動輸入。");
    }
  }

  let body: ReactNode;
  if (step === "scan")
    body = (
      <>
        <StepHeading index={1} title="加入驗證器 App">
          用驗證器 App 掃描。
        </StepHeading>
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-start">
          <div className="grid size-[180px] shrink-0 place-items-center rounded-xl border border-border bg-white p-2">
            {qr ? (
              <img src={qr} alt="驗證器設定 QR code" className="size-full" />
            ) : (
              <output aria-label="讀取中" className="block size-full">
                <Skeleton className="size-full rounded-md" />
              </output>
            )}
          </div>
          <div className="w-full min-w-0 text-sm">
            <p className="text-muted-foreground">在這支手機上設定？</p>
            <Button asChild variant="outline" className="mt-2 w-full rounded-full sm:w-auto">
              <a href={setup.uri}>
                <ExternalLink />
                用驗證器 App 開啟
              </a>
            </Button>
            <p className="mt-4 text-muted-foreground">或手動輸入金鑰</p>
            <button
              type="button"
              onClick={() => void copySecret()}
              className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-xl bg-muted px-3 py-2.5 text-left font-mono text-[13px] tracking-wide hover:bg-muted/70"
            >
              {grouped(setup.secret)}
              <Copy className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="sr-only">複製金鑰</span>
            </button>
          </div>
        </div>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="rounded-full" onClick={onCancel}>
            取消
          </Button>
          <Button className="ml-auto rounded-full" onClick={() => go("verify")}>
            下一步
          </Button>
        </div>
      </>
    );
  else if (step === "verify")
    body = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void verify();
        }}
      >
        <StepHeading index={2} title="輸入驗證器上的代碼">
          輸入目前的 6 位數。
        </StepHeading>
        <Label htmlFor="totp-code" className="sr-only">
          6 位數代碼
        </Label>
        <div className="max-w-sm">
          <OtpInput
            id="totp-code"
            length={6}
            value={code}
            onChange={setCode}
            disabled={busy}
            invalid={Boolean(error)}
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-6 flex gap-2">
          <Button type="button" variant="ghost" className="rounded-full" onClick={() => go("scan")}>
            上一步
          </Button>
          <Button type="submit" className="ml-auto rounded-full" disabled={busy || code.length < 6}>
            {busy && <Loader2 className="animate-spin" />}
            確認
          </Button>
        </div>
      </form>
    );
  else
    body = (
      <RecoveryCodesStep
        codes={codes}
        index={3}
        finishLabel={finishLabel}
        onFinished={onFinished}
      />
    );

  return (
    <StepSlide stepKey={step} direction={direction}>
      {body}
    </StepSlide>
  );
}
