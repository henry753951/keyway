import { ArrowLeft, Mail, MonitorSmartphone } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/lib/utils";
import type { RequestState } from "../device-approval/api";
import { endedTitle } from "../lib/sign-in-flow";
import { DelayedSpinner, useDelayedPending } from "@/ui/loading";

const pill =
  "h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]";

/** 返回 at the top of a step after the email. */
export function BackLink({
  onClick,
  disabled,
  blocked,
}: {
  onClick: () => void;
  /** Greyed (pass the busy state through useDelayedPending: only past 300 ms). */
  disabled?: boolean;
  /** Takes no press now, without a change in look (an action is running). */
  blocked?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => !blocked && onClick()}
      disabled={disabled}
      aria-disabled={blocked || undefined}
      className="group -ml-1 mb-6 inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-sm text-muted-foreground hover:text-foreground focus-inset disabled:opacity-50"
    >
      <ArrowLeft
        className="size-4 transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none"
        aria-hidden
      />
      返回
    </button>
  );
}

export function StepTitle({ title, line }: { title: ReactNode; line?: ReactNode }) {
  return (
    <>
      <h1 className="text-[28px] leading-tight font-bold tracking-tight text-balance">{title}</h1>
      {line && (
        <p className="mt-1.5 text-sm text-pretty break-words text-muted-foreground">{line}</p>
      )}
    </>
  );
}

/**
 * After the email step: how to confirm it is you. The same two actions for every identity, so
 * this screen never says whether the account exists or has devices.
 */
export function ChooseStep({
  identity,
  busy,
  onMail,
  onDevices,
}: {
  identity: string;
  busy: "mail" | "devices" | null;
  onMail?: () => void;
  onDevices: () => void;
}) {
  // The email step's button is gone: keyboard focus continues on the first choice.
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  // The choices take no press while one runs (the caller checks busy); grey only past 300 ms.
  const slow = useDelayedPending(busy !== null);
  return (
    <div>
      <StepTitle title="驗證身分" line={identity} />
      <div className="mt-8 grid gap-3">
        {onMail && (
          <Button
            ref={first}
            type="button"
            onClick={onMail}
            disabled={slow}
            aria-disabled={busy !== null || undefined}
            className={pill}
          >
            <DelayedSpinner pending={busy === "mail"} fallback={<Mail />} />
            寄送驗證碼
          </Button>
        )}
        <Button
          ref={onMail ? undefined : first}
          type="button"
          variant={onMail ? "secondary" : "default"}
          onClick={onDevices}
          disabled={slow}
          aria-disabled={busy !== null || undefined}
          className={cn(pill, onMail && "bg-card shadow-soft hover:bg-card/80")}
        >
          <DelayedSpinner pending={busy === "devices"} fallback={<MonitorSmartphone />} />
          用其他裝置核准
        </Button>
      </div>
    </div>
  );
}

/**
 * The number to tap on another signed-in device, or how that request ended. The same for every
 * identity: an unknown account or one without devices also shows a number until it expires.
 */
export function DeviceStep({
  number,
  state,
  busy,
  onMail,
}: {
  number: number;
  state: RequestState;
  busy: boolean;
  onMail?: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const slow = useDelayedPending(busy);
  const ended = endedTitle(state);
  if (ended)
    return (
      <div aria-live="polite">
        <StepTitle title={ended} />
        {onMail && (
          <Button
            type="button"
            onClick={onMail}
            disabled={slow}
            aria-disabled={busy || undefined}
            className={cn(pill, "mt-8")}
          >
            <DelayedSpinner pending={busy} fallback={<Mail />} />
            寄送驗證碼
          </Button>
        )}
      </div>
    );
  return (
    <div aria-live="polite">
      <StepTitle title="在其他裝置上核准" />
      <m.p
        initial={reduced ? false : { opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 28 }}
        className="mt-6 text-[64px] leading-none font-semibold tracking-tight tabular-nums"
        aria-label={`數字 ${number}`}
      >
        {number}
      </m.p>
      <p className="mt-4 text-sm text-pretty text-muted-foreground">
        在已登入的裝置上點選 {number}，並用 Passkey 確認。
      </p>
      {onMail && (
        <button
          type="button"
          onClick={onMail}
          disabled={slow}
          aria-busy={busy || undefined}
          className="-mx-2 mt-6 min-h-11 rounded-lg px-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-inset disabled:opacity-50"
        >
          {slow ? "寄送中…" : "改用驗證碼"}
        </button>
      )}
    </div>
  );
}
