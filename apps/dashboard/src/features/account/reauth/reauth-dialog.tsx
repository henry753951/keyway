import { PasskeyIcon } from "@/components/passkey-icon";
import { AlertCircle, ChevronDown, KeyRound, Loader2, Mail, Smartphone } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ApiError,
  getReauthStatus,
  startOAuth,
  startReauthEmail,
  verifyReauthEmail,
  verifyReauthMfa,
} from "@/api/client";
import type { ReauthResult, ReauthStatus } from "@/api/contract";
import { PendingIndicator } from "@/components/loading";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { BLOCKED_TEXT, useProviderHop } from "@/features/auth/lib/use-provider-hop";
import { currentReauthWindowMode } from "@/lib/display-mode";
import { OtpInput } from "@/features/auth/components/otp-input";
import { useChallengeCache } from "@/features/auth/lib/passkey-challenge";
import {
  getBoundReauthOptions,
  passkeyError,
  PRESS_AGAIN,
  refusedWithoutSheet,
  reverifyWithPasskey,
} from "@/features/auth/lib/passkeys";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useNavigate } from "@/lib/navigate";
import {
  canSkipReauth,
  codeReady,
  isProviderMethod,
  reauthMethods,
  type ReauthMode,
  type ReauthMethod,
} from "./reauth-methods";

type CodeMethod = "email" | "totp" | "recovery";
type Step =
  | { name: "loading" }
  | { name: "ready"; status: ReauthStatus }
  | { name: "unavailable"; message: string };

/** Server refusals worded for this dialog; anything else falls back to the shared messages. */
const reauthErrors: Record<string, string> = {
  invalid_code: "驗證碼不正確或已過期，請再試一次或重新寄送。",
  invalid_mfa_code: "代碼不正確，請確認後再試一次。",
  mfa_not_enrolled: "這個帳號還沒有設定驗證器，請改用其他方式。",
  too_many_attempts: "錯誤次數過多，請 15 分鐘後再試，或改用其他方式。",
  rate_limited: "嘗試太頻繁，請稍等一分鐘再試。",
  delivery_failed: "驗證碼暫時寄不出去，請稍後再試或改用其他方式。",
};

const blankCodes: Record<CodeMethod, string> = { email: "", totp: "", recovery: "" };
const fieldId = (method: CodeMethod) => `reauth-${method}-code`;

/**
 * Proves it is still the signed-in account before a sensitive change, with any one of its
 * methods: a Passkey, a code sent to its own address (when the server sends mail), its linked
 * GitHub / Discord account (in a separate window, so this page and its action stay), the
 * authenticator or a recovery code.
 * The strongest method is the one primary action; the others open their code field in place.
 * Nothing here signs anyone in or out; on success the caller retries its action once.
 */
export function ReauthDialog({
  mode,
  open,
  userId,
  onDone,
}: {
  mode: ReauthMode;
  open: boolean;
  userId: string;
  onDone: (ok: boolean) => void;
}) {
  const navigate = useNavigate();
  const strong = mode === "strong";
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [active, setActive] = useState<CodeMethod | null>(null);
  const [emailSent, setEmailSent] = useState(false);
  const [codes, setCodes] = useState(blankCodes);
  const [pending, setPending] = useState<ReauthMethod | null>(null);
  const [error, setError] = useState<{ method: ReauthMethod; text: string } | null>(null);
  const reduced = useReducedMotion();
  const hop = useProviderHop();
  // A separate window's result counts only for the attempt that is still open.
  const attempt = useRef(0);
  const waiting = pending !== null && isProviderMethod(pending);

  useEffect(() => {
    attempt.current += 1;
    if (!open) return;
    const controller = new AbortController();
    setStep({ name: "loading" });
    setActive(null);
    setEmailSent(false);
    setCodes(blankCodes);
    setPending(null);
    setError(null);
    getReauthStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        if (canSkipReauth(mode, status.recentUntil)) return onDone(true);
        setStep({ name: "ready", status });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) return onDone(false);
        setStep({
          name: "unavailable",
          message: errorMessage(failure, "暫時無法開始驗證，請稍後再試。"),
        });
      });
    return () => controller.abort();
    // onDone is a fresh closure each render; the dialog restarts only when it opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  // Keyboard and screen-reader users land in the code field as soon as it opens.
  useEffect(() => {
    if (!active || (active === "email" && !emailSent)) return;
    const frame = requestAnimationFrame(() => document.getElementById(fieldId(active))?.focus());
    return () => cancelAnimationFrame(frame);
  }, [active, emailSent]);

  /** Only the account that asked may continue; another one cancels the original action. */
  function finish(result: ReauthResult) {
    if (result.userId !== userId) {
      toast.error("目前登入的帳號已變更，原本的操作已取消。");
      onDone(false);
      window.location.reload();
      return;
    }
    toast.success("已驗證，繼續剛才的操作。");
    onDone(true);
  }

  async function run(method: ReauthMethod, task: () => Promise<void>, fallback: string) {
    if (pending) return;
    setPending(method);
    setError(null);
    try {
      await task();
    } catch (failure) {
      // An ended session already returned the app to sign-in.
      if (failure instanceof ApiError && failure.status === 401) return onDone(false);
      const known = failure instanceof ApiError ? failure.code && reauthErrors[failure.code] : null;
      const text =
        known ?? (method === "passkey" ? passkeyError(failure) : errorMessage(failure, fallback));
      setError({ method, text });
    } finally {
      setPending(null);
    }
  }

  // Ready before the click, so get() runs inside it (WebKit needs the user activation).
  const passkeyChallenge = useChallengeCache(
    getBoundReauthOptions,
    open && step.name === "ready" && step.status.passkey,
  );

  /** Back from the linked account: the server renewed this session; confirm and continue. */
  async function confirmFromProvider(method: ReauthMethod, current: number) {
    try {
      const status = await getReauthStatus();
      if (current !== attempt.current) return;
      if (status.recentUntil && Date.parse(status.recentUntil) > Date.now()) {
        toast.success("已驗證，繼續剛才的操作。");
        setPending(null);
        onDone(true);
        return;
      }
      setError({ method, text: "驗證沒有完成，請再試一次。" });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) return onDone(false);
      setError({ method, text: errorMessage(failure, "驗證沒有完成，請再試一次。") });
    }
    setPending(null);
  }

  async function viaProvider(method: "github" | "discord") {
    if (pending) return;
    const current = attempt.current;
    setPending(method);
    setError(null);
    try {
      const path = window.location.pathname + window.location.search;
      const outcome = await hop(
        (popup) => startOAuth(method, "reauth", path, popup),
        {
          onResult: (result) => {
            if (current !== attempt.current) return;
            if (result?.kind === "reauthed") return void confirmFromProvider(method, current);
            setPending(null);
            setError({
              method,
              text: result?.kind === "error" ? result.message : "驗證沒有完成，請再試一次。",
            });
          },
          // Closed without a result: back to choosing (a late result still counts).
          onIdle: () => {
            if (current === attempt.current) setPending(null);
          },
        },
        currentReauthWindowMode(),
      );
      if (outcome === "blocked") {
        setPending(null);
        setError({ method, text: BLOCKED_TEXT.replace("登入視窗", "驗證視窗") });
      }
    } catch (failure) {
      setPending(null);
      if (failure instanceof ApiError && failure.status === 401) return onDone(false);
      setError({
        method,
        text: errorMessage(failure, `暫時無法前往 ${providerLabel[method]}，請稍後再試。`),
      });
    }
  }

  function cancel() {
    attempt.current += 1;
    setPending(null);
    onDone(false);
  }

  function choose(method: ReauthMethod) {
    if (isProviderMethod(method)) return void viaProvider(method);
    if (method === "passkey")
      return void run(
        "passkey",
        async () => {
          const startedAt = performance.now();
          try {
            // No await before this call: it must start within the click.
            finish(await reverifyWithPasskey(passkeyChallenge.take()));
          } catch (failure) {
            if (refusedWithoutSheet(failure, performance.now() - startedAt))
              throw new UserFacingError(PRESS_AGAIN);
            throw failure;
          } finally {
            void passkeyChallenge.prime();
          }
        },
        "",
      );
    setError(null);
    if (method === "email" && !emailSent)
      return void run(
        "email",
        async () => {
          await startReauthEmail();
          setEmailSent(true);
          setActive("email");
        },
        "驗證碼暫時無法寄出，請稍後再試。",
      );
    setActive((current) => (current === method ? null : method));
  }

  function submit(event: FormEvent<HTMLFormElement>, method: CodeMethod) {
    event.preventDefault();
    if (!codeReady(method, codes[method])) return;
    void run(
      method,
      async () =>
        finish(
          method === "email"
            ? await verifyReauthEmail(codes.email)
            : await verifyReauthMfa(
                method === "totp"
                  ? { totpCode: codes.totp }
                  : { recoveryCode: codes.recovery.trim() },
              ),
        ),
      "驗證沒有完成，請再試一次。",
    );
  }

  const status = step.name === "ready" ? step.status : null;
  const methods = status ? reauthMethods(status, mode) : null;
  const busy = pending !== null;

  const label = (method: ReauthMethod): string =>
    isProviderMethod(method)
      ? pending === method
        ? "在新視窗完成驗證…"
        : `使用 ${providerLabel[method]} 驗證`
      : method === "passkey"
        ? "使用 Passkey 驗證"
        : method === "email"
          ? emailSent
            ? `驗證碼已寄到 ${status?.email}`
            : `寄驗證碼到 ${status?.email}`
          : method === "totp"
            ? "驗證器 App 的代碼"
            : "復原碼";

  const panel = (method: ReauthMethod) => {
    if (method === "passkey" || isProviderMethod(method) || active !== method) return null;
    const value = codes[method];
    const set = (next: string) => {
      setCodes((current) => ({ ...current, [method]: next }));
      if (error?.method === method) setError(null);
    };
    const invalid = error?.method === method;
    return (
      <Reveal key={method} reduced={Boolean(reduced)}>
        <form
          onSubmit={(event) => submit(event, method)}
          className="grid grid-cols-1 gap-3 px-1 pt-2 pb-1"
          aria-label={label(method)}
        >
          {method === "recovery" ? (
            <Input
              id={fieldId(method)}
              value={value}
              onChange={(event) => set(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="xxxx-xxxx"
              aria-label="復原碼"
              aria-invalid={invalid || undefined}
              disabled={busy}
              className="h-12 rounded-xl border-0 bg-card font-mono tracking-wider shadow-none"
            />
          ) : (
            <OtpInput
              id={fieldId(method)}
              length={method === "email" ? 8 : 6}
              value={value}
              onChange={set}
              disabled={busy}
              invalid={invalid}
            />
          )}
          {invalid && <ErrorLine text={error.text} />}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              type="submit"
              disabled={busy || !codeReady(method, value)}
              className="h-11 flex-1 rounded-full sm:flex-none sm:px-6"
            >
              {pending === method && <Loader2 className="animate-spin" aria-hidden />}
              驗證並繼續
            </Button>
            {method === "email" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    "email",
                    async () => {
                      await startReauthEmail();
                      set("");
                      toast.success("已重新寄出驗證碼。");
                    },
                    "驗證碼暫時無法寄出，請稍後再試。",
                  )
                }
                className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
              >
                重新寄送
              </button>
            )}
          </div>
        </form>
      </Reveal>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && (!busy || waiting) && cancel()}>
      <DialogContent
        surface="adaptive"
        showCloseButton={false}
        // A code being typed is not lost to a stray tap; close with Cancel or Esc.
        onInteractOutside={(event) => event.preventDefault()}
        // While the methods load, Cancel is the only control; start on the sheet itself so
        // Tab reaches the primary method first once it appears.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="gap-6 sm:max-w-[25rem]"
      >
        <DialogHeader className="gap-1.5 text-left">
          <DialogTitle className="text-[17px] leading-snug">確認是你本人</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed">
            {strong ? "請使用 Passkey 或驗證器代碼。" : "再驗證一次就繼續，不會登出。"}
          </DialogDescription>
        </DialogHeader>

        {step.name === "loading" && (
          // A ceremony screen: only the spinner, after a short delay; no sentence.
          <div className="flex h-12 items-center">
            <PendingIndicator pending label="準備驗證方式" />
          </div>
        )}

        {step.name === "unavailable" && <ErrorLine text={step.message} />}

        {status && !methods && strong && (
          <div className="grid gap-3">
            <ErrorLine text="請先到帳號安全設定 Passkey 或驗證器。" />
            <Button
              onClick={() => {
                cancel();
                navigate("/security");
              }}
            >
              前往帳號安全
            </Button>
          </div>
        )}

        {status && !methods && !strong && (
          <ErrorLine text="這個帳號沒有可用的驗證方式。請登出後重新登入，5 分鐘內再執行這項操作。" />
        )}

        {methods && (
          <div className="grid grid-cols-1 gap-5">
            <div className="grid grid-cols-1 gap-1">
              <Button
                className="h-12 w-full rounded-full text-[15px]"
                disabled={busy}
                aria-expanded={
                  methods.primary === "passkey" || isProviderMethod(methods.primary)
                    ? undefined
                    : active === methods.primary
                }
                onClick={() => choose(methods.primary)}
              >
                {pending === methods.primary ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <MethodIcon method={methods.primary} />
                )}
                <span className="truncate">{label(methods.primary)}</span>
              </Button>
              {(methods.primary === "passkey" || isProviderMethod(methods.primary)) &&
                error?.method === methods.primary && (
                  <div className="px-1 pt-2">
                    <ErrorLine text={error.text} />
                  </div>
                )}
              {methods.primary !== "passkey" &&
                !isProviderMethod(methods.primary) &&
                error?.method === methods.primary &&
                active !== methods.primary && (
                  <div className="px-1 pt-2">
                    <ErrorLine text={error.text} />
                  </div>
                )}
              <AnimatePresence initial={false}>{panel(methods.primary)}</AnimatePresence>
            </div>

            {methods.others.length > 0 && (
              <div className="grid grid-cols-1 gap-1">
                <p className="px-1 pb-1 text-xs text-muted-foreground">或改用</p>
                {methods.others.map((method) => {
                  const open = active === method;
                  return (
                    <div key={method} className="min-w-0">
                      <button
                        type="button"
                        disabled={busy}
                        aria-expanded={
                          method === "passkey" || isProviderMethod(method) ? undefined : open
                        }
                        aria-controls={open ? fieldId(method) : undefined}
                        onClick={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-muted focus-visible:bg-muted disabled:opacity-60",
                          open && "bg-muted",
                        )}
                      >
                        <span className="grid size-5 place-items-center text-muted-foreground">
                          {pending === method ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden />
                          ) : (
                            <MethodIcon method={method} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{label(method)}</span>
                        {method !== "passkey" && !isProviderMethod(method) && (
                          <ChevronDown
                            aria-hidden
                            className={cn(
                              "size-4 text-muted-foreground transition-transform duration-200",
                              open && "rotate-180",
                            )}
                          />
                        )}
                      </button>
                      {!open && error?.method === method && (
                        <div className="px-3 pt-1 pb-2">
                          <ErrorLine text={error.text} />
                        </div>
                      )}
                      <AnimatePresence initial={false}>{panel(method)}</AnimatePresence>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <Button
          variant="ghost"
          className="h-11 rounded-full text-muted-foreground hover:text-foreground"
          disabled={busy && !waiting}
          onClick={cancel}
        >
          取消
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function MethodIcon({ method }: { method: ReauthMethod }) {
  if (isProviderMethod(method))
    return <ProviderIcon provider={method} className="size-4" aria-hidden />;
  const Icon =
    method === "passkey"
      ? PasskeyIcon
      : method === "email"
        ? Mail
        : method === "totp"
          ? Smartphone
          : KeyRound;
  return <Icon className="size-4" aria-hidden />;
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

/** Opens a method's code field in place; height only animates when motion is allowed. */
function Reveal({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  return (
    <m.div
      initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
      animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }}
      exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
      transition={{ duration: reduced ? 0.12 : 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="overflow-hidden"
    >
      {children}
    </m.div>
  );
}
