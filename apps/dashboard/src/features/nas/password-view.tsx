import { Check, Circle, Eye, EyeOff, PenLine, Sparkles, X } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Notice, PageHeader } from "@/ui/page-layout";
import { ActionRow, CopyRow, FieldRow, Section, ValueRow, insetControl } from "@/ui/list";
import { SaveBar } from "@/ui/settings-page";
import { DelayedSpinner, useDelayedPending } from "@/ui/loading";
import { Button } from "@/ui/button";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/ui/lib/utils";
import { useChallengeCache } from "@/features/auth/lib/passkey-challenge";
import { changeNasPassword, checkNasPassword, getVaultOptions, type NasAccount } from "./client";
import { randomPassword } from "./password";
import type { Crumb } from "@/components/breadcrumbs";
import { RisingMark } from "./rising-mark";
import { sealForChange, storePassword, VaultError, vaultMessages } from "./vault";

type Strength = Awaited<ReturnType<typeof checkNasPassword>>;
type Check = "ok" | "bad" | "wait" | "idle";
/**
 * A password DSM has accepted, and whether its encrypted copy was stored. `retry` is set when
 * the Passkey prompt did not complete; pressing the button tries once more from a click.
 */
type Applied = {
  password: string;
  username: string;
  vault: "saving" | "saved" | string;
  retry: { userId: string; version: number } | null;
};

const failureMessage = (failure: unknown) =>
  errorMessage(failure, "SMB 密碼暫時無法更新，NAS 上的密碼沒有變更。");

export function PasswordView({
  account,
  crumbs,
  onDone,
  onUnknown,
}: {
  account: NasAccount;
  crumbs: Crumb[];
  onDone: () => void;
  onUnknown: () => void;
}) {
  const reauth = useReauth();
  const [confirming, setConfirming] = useState(false);
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  // A change in progress refuses another at once; the rows grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState<Applied | null>(null);
  const active = account.status === "ACTIVE";
  // Fetched ahead, so the Passkey request starts inside the click (WebKit). Without a Passkey
  // the fetch fails, and the change falls back to 確認是你本人.
  const changeChallenge = useChallengeCache(getVaultOptions, active && !applied);

  /**
   * Sets the password on the NAS; only a confirmed success is ever shown as usable. With a
   * Passkey that supports it, one prompt seals the copy and counts as the re-check. `sealed`
   * is false after a first try that already used that prompt.
   */
  async function apply(password: string, sealed = true) {
    if (sealed) {
      let vault: Awaited<ReturnType<typeof sealForChange>> | null = null;
      try {
        vault = await sealForChange({ userId: account.userId, password }, changeChallenge.take());
      } catch (failure) {
        // A cancelled prompt cancels the change; no Passkey or no PRF takes the other path.
        if (failure instanceof VaultError && failure.problem === "cancelled")
          throw new ReauthCancelled();
      }
      if (vault) {
        const saved = await changeNasPassword(account, password, vault);
        setApplied({ password, username: saved.username, vault: "saved", retry: null });
        return;
      }
    }
    const saved = await reauth(() => changeNasPassword(account, password));
    setApplied({ password, username: saved.username, vault: "saving", retry: null });
    await keep(storePassword({ userId: saved.userId, version: saved.version, password }), saved);
  }

  /** Reports how storing the encrypted copy went. */
  async function keep(storing: Promise<void>, saved: { userId: string; version: number }) {
    try {
      await storing;
      setApplied((current) => current && { ...current, vault: "saved", retry: null });
    } catch (failure) {
      const problem = failure instanceof VaultError ? failure.problem : "failed";
      setApplied(
        (current) =>
          current && {
            ...current,
            vault:
              problem === "cancelled"
                ? "沒有加密保存，之後無法在這裡查看，請自行記下密碼。"
                : vaultMessages[problem === "not_stored" ? "failed" : problem],
            retry: problem === "cancelled" ? saved : null,
          },
      );
    }
  }

  // The automatic attempt follows the NAS request, so WebKit may refuse it without a click;
  // the retry button then starts the Passkey request inside its own click.
  const vaultChallenge = useChallengeCache(getVaultOptions, Boolean(applied?.retry));
  function retryVault() {
    if (!applied?.retry) return;
    const saved = applied.retry;
    const storing = storePassword({ ...saved, password: applied.password }, vaultChallenge.take());
    setApplied((current) => current && { ...current, vault: "saving", retry: null });
    void keep(storing, saved);
  }

  async function run(make: () => string, attempts: number) {
    if (busy || !active) return;
    setBusy(true);
    setError("");
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          // Only the first try seals with the Passkey; a redrawn password stores its copy after.
          await apply(make(), attempt === 1);
          return;
        } catch (failure) {
          // A generated password the NAS still refuses (it contained a name) is simply redrawn.
          const weak = failure instanceof ApiError && failure.code === "nas_password_too_weak";
          if (!weak || attempt >= attempts) throw failure;
        }
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "nas_password_result_unknown")
        onUnknown();
      if (!(failure instanceof ReauthCancelled)) setError(failureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (applied) return <AppliedView applied={applied} onDone={onDone} onRetry={retryVault} />;

  return (
    <div>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title="SMB 密碼"
        info="更換後，掛載資料夾和直接登入 DSM 都要使用新密碼。Keyway 登入方式不變。"
      />

      {account.errorCode === "nas_password_result_unknown" && (
        <Notice tone="warning" className="mb-6">
          上次更新沒有確認結果。先用當時的新密碼試試，不行就重新設定。
        </Notice>
      )}

      <Section label="新密碼" footer="這組密碼也能登入 DSM。支援的 Passkey 可加密保存新密碼。">
        <ActionRow
          icon={Sparkles}
          label="產生並設定新密碼"
          busy={busy && !manual}
          disabled={slow || !active}
          onClick={() => !busy && setConfirming(true)}
        />
        {!manual && (
          <ActionRow
            icon={PenLine}
            label="自己輸入密碼"
            disabled={slow || !active}
            onClick={() => !busy && setManual(true)}
            chevron
          />
        )}
      </Section>
      {error && !manual && (
        <p role="alert" className="mt-2 px-1 text-sm text-destructive">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="產生並設定新密碼？"
        description="原有的 DSM 和 SMB 密碼會立即失效，請用新密碼重新連線。"
        confirmLabel="產生並設定"
        onConfirm={() => {
          // Close first: re-verification may need its own dialog.
          setConfirming(false);
          void run(randomPassword, 3);
        }}
      />

      {manual && (
        <ManualPassword
          account={account}
          busy={busy}
          error={error}
          onSubmit={(password) => void run(() => password, 1)}
          onTyping={() => setError("")}
        />
      )}
    </div>
  );
}

/**
 * The moment a new password is in place: the mark assembles and its blue face lights once,
 * then the credentials appear. With reduced motion everything is simply shown.
 */
function AppliedView({
  applied,
  onDone,
  onRetry,
}: {
  applied: Applied;
  onDone: () => void;
  onRetry: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const reduced = useReducedMotion() ?? false;
  useEffect(() => heading.current?.focus(), []);
  // 完成 waits for the encrypted copy: no press until it is stored, greyed only past 300 ms.
  const storing = applied.vault === "saving";
  const slowStoring = useDelayedPending(storing);
  const reveal = (delay: number) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 8 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] as const },
        };
  return (
    <div className="pt-4">
      <div className="mb-8 flex flex-col items-center text-center">
        <RisingMark className="size-16" />
        <m.div {...reveal(0.45)}>
          <h1
            ref={heading}
            tabIndex={-1}
            className="mt-6 text-[22px] font-semibold tracking-tight outline-none"
          >
            新密碼已就緒
          </h1>
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            現在可以用這組帳號密碼掛載 NAS；電腦上儲存的舊密碼要更新。
          </p>
        </m.div>
      </div>
      <m.div {...reveal(0.6)}>
        <Section label="NAS 登入資料" className="mb-0">
          <CopyRow label="使用者名稱" value={applied.username} />
          <CopyRow label="SMB 密碼" value={applied.password} />
        </Section>
        <p
          className="mt-3 flex items-center gap-2 px-1 text-[13px] text-muted-foreground"
          aria-live="polite"
        >
          {applied.vault === "saving" ? (
            <>
              <DelayedSpinner pending className="size-3.5" />
              用 Passkey 加密保存，之後可以再查看…
            </>
          ) : applied.vault === "saved" ? (
            <>
              <Check className="size-3.5 text-success" aria-hidden />
              已用 Passkey 加密保存，之後可在 NAS 帳號頁再次查看。
            </>
          ) : (
            <span>
              {applied.vault}
              {applied.retry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="ml-1 font-medium text-primary underline-offset-4 hover:underline"
                >
                  用 Passkey 加密保存
                </button>
              )}
            </span>
          )}
        </p>
        <Button
          type="button"
          className="mt-8 h-12 w-full rounded-full sm:w-auto sm:px-10"
          disabled={slowStoring}
          aria-disabled={storing || undefined}
          onClick={() => !storing && onDone()}
        >
          完成
        </Button>
      </m.div>
    </div>
  );
}

function ManualPassword({
  account,
  busy,
  error,
  onSubmit,
  onTyping,
}: {
  account: NasAccount;
  busy: boolean;
  error: string;
  onSubmit: (password: string) => void;
  onTyping: () => void;
}) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const slow = useDelayedPending(busy);
  // The NAS's score for one exact password; stale once the password changes.
  const [scoredFor, setScoredFor] = useState<{ password: string; result: Strength | null } | null>(
    null,
  );
  const [checkError, setCheckError] = useState("");
  const latest = useRef("");
  const input = useRef<HTMLInputElement>(null);
  const active = account.status === "ACTIVE";
  const longEnough = password.length >= 16 && new TextEncoder().encode(password).length <= 127;
  const strength = scoredFor?.password === password ? scoredFor.result : null;
  const checking = longEnough && active && scoredFor?.password !== password;

  useEffect(() => input.current?.focus(), []);
  // Ask the NAS to score the password once typing pauses.
  useEffect(() => {
    latest.current = password;
    if (!longEnough || !active) return;
    const timer = setTimeout(async () => {
      try {
        const result = await checkNasPassword(password);
        if (latest.current === password) setScoredFor({ password, result });
      } catch (failure) {
        if (latest.current !== password) return;
        setScoredFor({ password, result: null });
        setCheckError(errorMessage(failure, "暫時無法檢查密碼強度。"));
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [password, longEnough, active]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && strength?.acceptable) onSubmit(password);
  }

  const scored = strength !== null;
  const strong = scored && strength.score === 4 && strength.entropy >= 60;
  const state = (ok: boolean | null): Check =>
    ok === null ? (checking ? "wait" : "idle") : ok ? "ok" : "bad";
  const checks: { label: string; state: Check }[] = [
    { label: "至少 16 個字元", state: password ? (longEnough ? "ok" : "bad") : "idle" },
    { label: "NAS 評為最高強度", state: state(scored ? strong : null) },
    {
      label: "不含姓名、帳號或 Email",
      // Only the server knows these; a strong password it still refuses contains one.
      state: state(scored && strong ? strength.acceptable : null),
    },
  ];

  return (
    <form onSubmit={submit} className="mt-8">
      <Section caption="自訂密碼">
        <FieldRow
          id="nas-password"
          label="密碼"
          hint={password ? <span id="nas-password-state">尚未儲存</span> : undefined}
        >
          <span className="flex items-center">
            <input
              ref={input}
              id="nas-password"
              type={visible ? "text" : "password"}
              value={password}
              autoComplete="new-password"
              spellCheck={false}
              autoCapitalize="off"
              maxLength={127}
              disabled={slow || !active}
              readOnly={busy}
              aria-describedby={password ? "nas-password-state" : undefined}
              onChange={(event) => {
                setPassword(event.target.value);
                setCheckError("");
                onTyping();
              }}
              className={cn(insetControl, "font-mono text-[16px] tracking-tight md:text-[16px]")}
            />
            <button
              type="button"
              aria-label={visible ? "隱藏密碼" : "顯示密碼"}
              aria-pressed={visible}
              onClick={() => setVisible(!visible)}
              className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
            >
              {visible ? (
                <EyeOff className="size-4" aria-hidden />
              ) : (
                <Eye className="size-4" aria-hidden />
              )}
            </button>
          </span>
        </FieldRow>
      </Section>

      <Section label="密碼條件">
        {checks.map((item) => (
          <ValueRow
            key={item.label}
            leading={<CheckIcon state={item.state} />}
            label={item.label}
            muted={item.state === "idle" || item.state === "wait"}
          />
        ))}
      </Section>

      <SaveBar
        label="儲存密碼"
        busy={busy}
        disabled={!active || !strength?.acceptable}
        error={error || checkError}
      />
    </form>
  );
}

function CheckIcon({ state }: { state: Check }) {
  if (state === "wait")
    return (
      <DelayedSpinner
        pending
        label="檢查中"
        className="size-4 text-muted-foreground"
        fallback={<Circle className="size-4 text-muted-foreground/50" aria-label="檢查中" />}
      />
    );
  if (state === "ok") return <Check className="size-4 text-success" aria-label="符合" />;
  if (state === "bad") return <X className="size-4 text-destructive" aria-label="不符合" />;
  return <Circle className="size-4 text-muted-foreground/50" aria-hidden />;
}
