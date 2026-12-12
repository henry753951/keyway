import { ArrowLeft, Loader2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { ApiError, verifyMfa } from "@/api/client";
import type { Me } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { OtpInput } from "./otp-input";

/**
 * After email or GitHub / Discord: the authenticator's 6-digit code, or a recovery code when
 * the phone is not at hand. An expired or locked attempt sends the person back to start.
 */
export function SecondStep({
  onAuthenticated,
  onRestart,
}: {
  onAuthenticated: (me: Me) => void;
  onRestart: (message?: string) => void;
}) {
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onAuthenticated(
        await verifyMfa(mode === "totp" ? { code } : { recoveryCode: recovery.trim() }),
      );
    } catch (failure) {
      if (failure instanceof ApiError && (failure.code === "mfa_expired" || failure.status === 429))
        return onRestart(errorMessage(failure, "這次登入已逾時，請重新登入。"));
      setError(errorMessage(failure, "代碼不正確，請再試一次。"));
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => onRestart()}
        className="group -ml-1 mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft
          className="size-4 transition-transform group-hover:-translate-x-0.5"
          aria-hidden
        />
        重新登入
      </button>
      <AnimatePresence mode="wait" initial={false}>
        <m.form
          key={mode}
          onSubmit={submit}
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? undefined : { opacity: 0, y: -6, transition: { duration: 0.1 } }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">
            {mode === "totp" ? "輸入驗證器代碼" : "使用復原碼"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {mode === "totp"
              ? "開啟驗證器 App，輸入目前的 6 位數代碼。"
              : "輸入一組保存的復原碼；用過的復原碼會失效。"}
          </p>
          <div className="mt-7">
            {mode === "totp" ? (
              <>
                <Label htmlFor="mfa-code" className="sr-only">
                  6 位數代碼
                </Label>
                <OtpInput
                  id="mfa-code"
                  length={6}
                  value={code}
                  onChange={setCode}
                  disabled={busy}
                  invalid={Boolean(error)}
                />
              </>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="mfa-recovery">復原碼</Label>
                <Input
                  id="mfa-recovery"
                  value={recovery}
                  onChange={(event) => setRecovery(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="xxxx-xxxx"
                  className="h-12 rounded-full bg-card font-mono tracking-wider"
                />
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            disabled={busy || (mode === "totp" ? code.length < 6 : recovery.trim().length < 8)}
            className="mt-5 h-12 w-full rounded-full text-[15px]"
          >
            {busy && <Loader2 className="animate-spin" />}
            登入
          </Button>
          <button
            type="button"
            onClick={() => {
              setMode(mode === "totp" ? "recovery" : "totp");
              setError("");
            }}
            className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {mode === "totp" ? "手機不在身邊？改用復原碼" : "改用驗證器代碼"}
          </button>
        </m.form>
      </AnimatePresence>
    </>
  );
}
