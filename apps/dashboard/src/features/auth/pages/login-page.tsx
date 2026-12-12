import { ProjectLinks } from "@/components/project-links";
import { PasskeyIcon } from "@/ui/passkey-icon";
import { ArrowRight, Mail } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  getEmailSignInOptions,
  getMe,
  getOAuthProviders,
  retryAfterOf,
  startOAuth,
  verifyEmailLogin,
} from "@/api/client";
import type { Me, ProviderKey } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { errorMessage } from "@/lib/errors";
import { CHALLENGE_FAILED, HumanCheckDialog, useHumanCheck, waitText } from "../human-check";
import { cn } from "@/ui/lib/utils";
import { BrandMark } from "@/app/components/brand-mark";
import { AutoHeight } from "../components/auto-height";
import { CodeActions } from "../components/code-actions";
import { BackLink, ChooseStep, DeviceStep, StepTitle } from "../components/email-steps";
import { LoginBackdrop } from "../components/login-backdrop";
import { OtpInput, refocusCode } from "../components/otp-input";
import { ProviderButtons, SendCodeButton } from "../components/login-actions";
import { SignInCeremony } from "../components/sign-in-ceremony";
import { askDevices, mailCodeInstead, startSignIn, waitForApproval } from "../device-approval/api";
import { SecondStep } from "../components/second-step";
import {
  DestinationLine,
  leavingFor,
  useSignInDestination,
} from "../components/sign-in-destination";
import { useChallengeCache } from "../lib/passkey-challenge";
import { signInFlow, stepDepth } from "../lib/sign-in-flow";
import { BLOCKED_TEXT, useProviderHop, WAITING_TEXT } from "../lib/use-provider-hop";
import {
  conditionalPasskeyLogin,
  getBoundLoginOptions,
  loginWithPasskey,
  passkeyError,
  PRESS_AGAIN,
  refusedWithoutSheet,
} from "../lib/passkeys";
import { DelayedSpinner, useDelayedPending } from "@/ui/loading";

const ease = [0.16, 1, 0.3, 1] as const;

/** Identity and code steps slide past each other in the direction of travel (±1). */
const slide = {
  enter: (direction: number) => ({ opacity: 0, x: 16 * direction }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -16 * direction }),
};

/** A refused sign-in step, in words: the security check, or how long to wait. */
function failure(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code === "challenge_required") return CHALLENGE_FAILED;
  const wait = retryAfterOf(error);
  if (wait !== null) return `嘗試太多次，請 ${waitText(wait)}後再試。`;
  return errorMessage(error, fallback);
}

/**
 * Sign in with a Passkey, GitHub / Discord, or the account (username or email): after its one
 * human check, 寄送驗證碼 (an 8-digit code by email) or 用其他裝置核准. Accounts with an
 * authenticator then enter its code (except after a Passkey or an approval).
 */
export function LoginPage({
  onAuthenticated: complete,
  returnTo,
  initialError,
  initialNotice,
  needsSecondStep = false,
}: {
  onAuthenticated: (me: Me) => void;
  /** The validated continuation of the app waiting for this sign-in, if any. */
  returnTo: string | null;
  /** Why the last GitHub / Discord round trip did not sign in. */
  initialError?: string | undefined;
  /** A short note, e.g. 已登出 after signing out here. */
  initialNotice?: string | undefined;
  /** Back from GitHub / Discord with an authenticator to enter next. */
  needsSecondStep?: boolean;
}) {
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, go] = useReducer(
    signInFlow,
    needsSecondStep ? { name: "mfa" as const } : { name: "identity" as const },
  );
  const [busy, setBusy] = useState<"passkey" | "submit" | "mail" | "devices" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(
    initialError
      ? { text: initialError, error: true }
      : initialNotice
        ? { text: initialNotice, error: false }
        : null,
  );
  const [providers, setProviders] = useState<ProviderKey[]>([]);
  const [sent, setSent] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState<boolean | null>(null);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const human = useHumanCheck(siteKey);
  // Signed in: the ceremony greets the person, then the app continues.
  const [welcome, setWelcome] = useState<Me | null>(null);
  const onAuthenticated = (me: Me) => setWelcome(me);
  const [leaving, setLeaving] = useState<ProviderKey | null>(null);
  const destination = useSignInDestination(returnTo);
  const hop = useProviderHop();

  useEffect(() => {
    const controller = new AbortController();
    getEmailSignInOptions(controller.signal)
      .then((options) => {
        setEmailEnabled(options.enabled);
        setSiteKey(options.siteKey);
      })
      .catch(() => undefined);
    getOAuthProviders(controller.signal)
      .then((list) =>
        setProviders(list.filter((item) => item.configured).map((item) => item.provider)),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function providerLogin(provider: ProviderKey) {
    if (busy || leaving) return;
    setLeaving(provider);
    setMessage(null);
    try {
      const requested = new URLSearchParams(window.location.search).get("returnTo") ?? undefined;
      const outcome = await hop((popup) => startOAuth(provider, "login", requested, popup), {
        onIdle: () => {
          setLeaving(null);
          setMessage(null);
        },
        onResult: (result) => {
          setLeaving(null);
          setMessage(null);
          if (result?.kind === "second-step") go({ type: "second-step" });
          else if (result?.kind === "error") setMessage({ error: true, text: result.message });
          else if (result?.kind === "signed-in")
            void getMe()
              .then(onAuthenticated)
              .catch((error: unknown) =>
                setMessage({
                  error: true,
                  text: errorMessage(error, "登入暫時無法完成，請稍後再試。"),
                }),
              );
        },
      });
      if (outcome === "waiting") setMessage({ error: false, text: WAITING_TEXT });
      else if (outcome === "blocked") {
        setLeaving(null);
        setMessage({ error: true, text: BLOCKED_TEXT });
      }
    } catch (error) {
      setLeaving(null);
      setMessage({
        error: true,
        text: errorMessage(error, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`),
      });
    }
  }

  const reduced = useReducedMotion() ?? false;

  /** The email step: the one human check, then a request that looks alike for everyone. */
  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || leaving) return;
    setBusy("submit");
    setMessage(null);
    try {
      const headers = await human.headers();
      if (!headers) return; // 取消 in the check: stay here with the email kept.
      const request = await startSignIn(identity.trim(), headers);
      setSent(true);
      await new Promise((resolve) => window.setTimeout(resolve, reduced ? 0 : 200));
      setSent(false);
      setCode("");
      go({ type: "started", request });
    } catch (error) {
      if (error instanceof ApiError && error.code === "challenge_required") human.forget();
      setMessage({ error: true, text: failure(error, "登入暫時無法完成，請稍後再試。") });
    } finally {
      setBusy(null);
    }
  }

  /** 寄送驗證碼, 改用驗證碼 and 重新寄送: covered by the email step's check. */
  async function mail() {
    if (!emailEnabled) return;
    if (step.name !== "choose" && step.name !== "device" && step.name !== "code") return;
    const resend = step.name === "code";
    if (busy) return;
    setBusy("mail");
    setMessage(null);
    try {
      await mailCodeInstead(step.request.requestId);
      go({ type: "mailed", at: Date.now() });
      if (resend) {
        setCode("");
        setMessage({
          error: false,
          text: "已重新寄送。若仍未收到，可能是嘗試太多次，請稍後再試。",
        });
        refocusCode("login-code");
      }
    } catch (error) {
      setMessage({ error: true, text: failure(error, "目前無法寄送驗證碼，請稍後再試。") });
    } finally {
      setBusy(null);
    }
  }

  async function devices() {
    if (step.name !== "choose" || busy) return;
    setBusy("devices");
    setMessage(null);
    try {
      const { expiresAt } = await askDevices(step.request.requestId);
      go({ type: "asked", expiresAt });
    } catch (error) {
      setMessage({
        error: true,
        text: failure(
          error,
          emailEnabled
            ? "目前無法詢問其他裝置，請改用驗證碼。"
            : "目前無法詢問其他裝置，請稍後再試。",
        ),
      });
    } finally {
      setBusy(null);
    }
  }

  async function verify(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy || code.length < 8) return;
    setBusy("submit");
    setMessage(null);
    try {
      const result = await verifyEmailLogin(identity.trim(), code);
      if (result === "mfa") go({ type: "second-step" });
      else onAuthenticated(result);
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof ApiError && error.status === 401
            ? "驗證碼不對，請輸入最新的一組。"
            : failure(error, "登入暫時無法完成，請稍後再試。"),
      });
      refocusCode("login-code");
    } finally {
      setBusy(null);
    }
  }

  /** 返回 / 使用其他帳號: back to the email, which stays typed. */
  function restart(text?: string) {
    setCode("");
    setMessage(text ? { text, error: true } : null);
    go({ type: "restart" });
    // Ready to change: the address stays, selected, so typing replaces it.
    window.requestAnimationFrame(() => {
      const field = document.getElementById("login-identity");
      if (!(field instanceof HTMLInputElement)) return;
      field.focus({ preventScroll: true });
      field.select();
    });
  }

  // Passkey autofill on the identity field, only while that field has focus, re-armed before
  // each challenge expires. Only one WebAuthn request may be open: leaving the field (which
  // pressing the Passkey button does first) aborts it before the button's own request starts,
  // so the two never race. `settled` tracks when an aborted request has really finished.
  const autofill = useRef<{ controller: AbortController; settled: Promise<void> } | null>(null);
  const authenticated = useRef(onAuthenticated);
  useEffect(() => {
    authenticated.current = onAuthenticated;
  });
  const [autofillRound, setAutofillRound] = useState(0);
  const [identityFocused, setIdentityFocused] = useState(false);
  // While the button's own sheet is open nothing re-arms autofill; it resumes afterwards.
  const ceremonyOpen = useRef(false);
  // Its own ready challenge, so focusing the field registers the request immediately.
  const onIdentity = step.name === "identity";
  const autofillChallenge = useChallengeCache(getBoundLoginOptions, onIdentity && !welcome);
  useEffect(() => {
    if (!onIdentity || !identityFocused || ceremonyOpen.current) return;
    const controller = new AbortController();
    const rearm = window.setTimeout(() => {
      controller.abort();
      setAutofillRound((round) => round + 1);
    }, 100_000);
    const request = {
      controller,
      settled: conditionalPasskeyLogin(controller.signal, autofillChallenge.take())
        .then((me) => {
          if (me) authenticated.current(me);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setMessage({ error: true, text: passkeyError(error) });
        })
        .finally(() => {
          if (autofill.current === request) autofill.current = null;
          void autofillChallenge.prime();
        }),
    };
    autofill.current = request;
    return () => {
      window.clearTimeout(rearm);
      controller.abort();
    };
  }, [onIdentity, identityFocused, autofillRound, autofillChallenge]);

  /**
   * Moving to another control (the Passkey button, say) ends the autofill request right away,
   * not after the next render. The whole window losing focus does not: that is the system's
   * own Passkey sheet opening for the account picked from the list.
   */
  function leaveIdentity() {
    window.setTimeout(() => {
      if (!document.hasFocus()) return;
      autofill.current?.controller.abort();
      setIdentityFocused(false);
    });
  }

  // A challenge is kept ready so the click reaches navigator.credentials.get() without
  // awaiting the network: WebKit opens the sheet only within the click's user activation.
  const loginChallenge = useChallengeCache(getBoundLoginOptions, onIdentity && !welcome);

  async function passkeyLogin() {
    if (busy || leaving) return;
    // Everything up to loginWithPasskey() runs synchronously inside the click. The autofill
    // request is aborted but not awaited: WebKit queues the new request until the old one is
    // cancelled, whereas awaiting here would spend the user activation (WebKit bug 258642).
    const racing = autofill.current;
    racing?.controller.abort();
    ceremonyOpen.current = true;
    const startedAt = performance.now();
    const ceremony = loginWithPasskey(loginChallenge.take());
    setBusy("passkey");
    setMessage(null);
    try {
      onAuthenticated(await ceremony);
    } catch (error) {
      if (refusedWithoutSheet(error, performance.now() - startedAt)) {
        // Some WebKit versions never settle an aborted autofill request; wait a moment at most.
        if (racing)
          await Promise.race([
            racing.settled,
            new Promise((resolve) => window.setTimeout(resolve, 1_000)),
          ]);
        setMessage({ error: true, text: PRESS_AGAIN });
      } else setMessage({ error: true, text: passkeyError(error) });
    } finally {
      ceremonyOpen.current = false;
      setBusy(null);
      setAutofillRound((round) => round + 1);
      void loginChallenge.prime();
    }
  }

  // While the number is on screen, wait for the other device; the server holds each call.
  const waitingOn = step.name === "device" && step.state === "pending" ? step.request : null;
  useEffect(() => {
    if (!waitingOn) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const deadline = window.setTimeout(
      () => {
        controller.abort();
        go({ type: "answered", state: "expired" });
      },
      Math.max(0, Date.parse(waitingOn.expiresAt) - Date.now()),
    );
    async function wait(id: string) {
      if (controller.signal.aborted) return;
      try {
        const answer = await waitForApproval(id, controller.signal);
        if (controller.signal.aborted) return;
        if (answer.me) {
          window.clearTimeout(deadline);
          return authenticated.current(answer.me);
        }
        if (answer.state !== "pending")
          return go({
            type: "answered",
            state: answer.state === "approved" ? "expired" : answer.state,
          });
        retry = window.setTimeout(() => void wait(id), 250);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status))
          return go({ type: "answered", state: "expired" });
        retry = window.setTimeout(
          () => void wait(id),
          Math.max(3, retryAfterOf(error) ?? 0) * 1000,
        );
      }
    }
    void wait(waitingOn.requestId);
    return () => {
      window.clearTimeout(deadline);
      window.clearTimeout(retry);
      controller.abort();
    };
  }, [waitingOn]);

  // A complete code signs in by itself (typed, pasted or filled from Mail / Messages), once.
  const tried = useRef("");
  useEffect(() => {
    if (step.name !== "code" || code.length < 8 || tried.current === code) return;
    tried.current = code;
    void verify();
    // `verify` reads the current code; only a new complete code starts it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [step.name, code]);

  const depth = stepDepth[step.name];
  const [lastDepth, setLastDepth] = useState(depth);
  const [direction, setDirection] = useState(1);
  if (lastDepth !== depth) {
    setLastDepth(depth);
    setDirection(depth > lastDepth ? 1 : -1);
  }
  const verifying = busy === "passkey" || (busy === "submit" && step.name === "code");
  // Controls refuse a press at once (each action checks busy); they grey out only past 300 ms.
  const slow = useDelayedPending(busy !== null || leaving !== null);
  const messageLine = (
    <AnimatePresence initial={false}>
      {message && (
        <m.p
          key={message.text}
          role={message.error ? "alert" : "status"}
          initial={reduced ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={reduced ? undefined : { opacity: 0, height: 0 }}
          transition={{ duration: 0.25, ease }}
          className={cn(
            "overflow-hidden text-sm",
            message.error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {message.text}
        </m.p>
      )}
    </AnimatePresence>
  );

  return (
    <div className="relative isolate flex min-h-dvh flex-col">
      <LoginBackdrop />
      <HumanCheckDialog {...human.dialog} />
      <SignInCeremony
        phase={welcome ? "welcome" : verifying ? "verifying" : null}
        name={welcome?.displayName}
        leaving={leavingFor(destination)}
        onDone={() => welcome && complete(welcome)}
      />
      {/* One gentle fade on arrival; after that only state changes move. */}
      <m.main
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease }}
        className="flex flex-1 overflow-x-clip px-5 py-10 sm:px-10"
      >
        {/* One centred column on the page itself; the controls carry their own surfaces. */}
        <div className="m-auto w-full max-w-[360px]">
          <AutoHeight step={step.name}>
            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
              <m.div
                key={step.name}
                custom={direction}
                variants={reduced ? undefined : slide}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.28, ease }}
              >
                {step.name === "mfa" ? (
                  <SecondStep onAuthenticated={onAuthenticated} onRestart={restart} />
                ) : step.name === "identity" ? (
                  <>
                    <BrandMark className="size-12" />
                    <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight">
                      登入 Keyway
                    </h1>
                    <DestinationLine destination={destination} />
                    <div>
                      <Button
                        type="button"
                        onClick={() => void passkeyLogin()}
                        disabled={slow}
                        aria-disabled={busy !== null || leaving !== null || undefined}
                        className="mt-8 h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]"
                      >
                        <PasskeyIcon className="size-[18px]" />
                        使用 Passkey 登入
                      </Button>
                    </div>
                    {emailEnabled !== null && (
                      <>
                        <p className="mt-8 mb-3 text-xs text-muted-foreground">或用帳號登入</p>
                        <form onSubmit={start} className="grid gap-4">
                          <div className="grid gap-2">
                            <Label htmlFor="login-identity" className="sr-only">
                              帳號或電子郵件
                            </Label>
                            <div className="relative">
                              <Mail
                                aria-hidden
                                className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
                              />
                              <Input
                                placeholder="帳號或電子郵件"
                                id="login-identity"
                                required
                                minLength={2}
                                maxLength={254}
                                value={identity}
                                onChange={(event) => setIdentity(event.target.value)}
                                onFocus={() => {
                                  setIdentityFocused(true);
                                  human.prepare();
                                }}
                                onBlur={leaveIdentity}
                                autoComplete="username webauthn"
                                className="h-12 rounded-2xl bg-card pr-32 pl-11 transition-[border-color,box-shadow]"
                              />
                              <SendCodeButton
                                state={sent ? "sent" : busy === "submit" ? "sending" : "idle"}
                                disabled={slow || sent}
                              />
                            </div>
                          </div>
                        </form>
                      </>
                    )}
                    <div className="mt-4">{messageLine}</div>
                    {providers.length > 0 && (
                      <ProviderButtons
                        providers={providers}
                        leaving={leaving}
                        disabled={slow}
                        onChoose={(provider) => void providerLogin(provider)}
                      />
                    )}
                    <p className="mt-8 text-xs text-muted-foreground">
                      還沒有登入方式？請向管理員索取邀請連結。
                    </p>
                  </>
                ) : step.name === "choose" ? (
                  <>
                    <BackLink onClick={() => restart()} disabled={slow} blocked={busy !== null} />
                    <ChooseStep
                      identity={identity.trim()}
                      busy={busy === "mail" || busy === "devices" ? busy : null}
                      onMail={emailEnabled ? () => void mail() : undefined}
                      onDevices={() => void devices()}
                    />
                    <div className="mt-4">{messageLine}</div>
                  </>
                ) : step.name === "device" ? (
                  <>
                    <BackLink onClick={() => restart()} disabled={slow} blocked={busy !== null} />
                    <DeviceStep
                      number={step.request.number}
                      state={step.state}
                      busy={busy === "mail"}
                      onMail={emailEnabled ? () => void mail() : undefined}
                    />
                    <div className="mt-4">{messageLine}</div>
                  </>
                ) : (
                  <form onSubmit={(event) => void verify(event)}>
                    <StepTitle
                      title="輸入驗證碼"
                      line={`若 ${identity.trim()} 可用電子郵件登入，驗證碼已寄出。`}
                    />
                    <div className="mt-7 grid gap-4">
                      <OtpInput
                        id="login-code"
                        value={code}
                        onChange={(value) => {
                          setCode(value);
                          if (message?.error) setMessage(null);
                        }}
                        disabled={busy === "submit" && slow}
                        invalid={message?.error}
                        focusOnMount
                      />
                      {messageLine}
                      <Button
                        type="submit"
                        disabled={slow || code.length < 8}
                        aria-busy={busy === "submit" || undefined}
                        className="group h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]"
                      >
                        <DelayedSpinner pending={busy === "submit"} />
                        登入
                        {!(busy === "submit" && slow) && (
                          <ArrowRight className="-ml-1 transition-transform duration-300 group-hover:translate-x-0.5 motion-reduce:transition-none" />
                        )}
                      </Button>
                    </div>
                    <CodeActions
                      key={step.resendAt}
                      resendAt={step.resendAt}
                      busy={busy !== null}
                      onResend={() => void mail()}
                      onChange={() => restart()}
                      labels={{
                        change: "使用其他帳號",
                        resend: "重新寄送",
                        resendIn: (seconds) => `${seconds} 秒後可重新寄送`,
                      }}
                    />
                  </form>
                )}
              </m.div>
            </AnimatePresence>
          </AutoHeight>
        </div>
      </m.main>
      <footer className="px-5 pb-6 text-center text-xs text-muted-foreground">
        <ProjectLinks />
      </footer>
    </div>
  );
}
