import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { AutoHeight } from "@/features/auth/components/auto-height";
import { LoginBackdrop } from "@/features/auth/components/login-backdrop";
import type { Lang, Words } from "./i18n";

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * The frame of every page an external person sees: the sign-in page's calm backdrop, one
 * centred column (no card), steps that slide, and the language switch in the footer.
 */
export function GuestShell({
  step,
  lang,
  t,
  onLang,
  children,
}: {
  step: string;
  lang: Lang;
  t: Words;
  onLang: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <div
      className="relative isolate flex min-h-dvh flex-col"
      lang={lang === "zh" ? "zh-Hant" : "en"}
    >
      <LoginBackdrop />
      <main className="flex flex-1 overflow-x-clip px-5 py-10 sm:px-10">
        <div className="m-auto w-full max-w-[380px]">
          <AutoHeight step={step}>
            <AnimatePresence mode="popLayout" initial={false}>
              <m.div
                key={step}
                initial={reduced ? false : { opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduced ? undefined : { opacity: 0, x: -24 }}
                transition={{ duration: 0.28, ease }}
              >
                {children}
              </m.div>
            </AnimatePresence>
          </AutoHeight>
        </div>
      </main>
      <footer className="flex items-center justify-center gap-3 px-5 pb-6 text-xs text-muted-foreground">
        <span>Keyway</span>
        <span aria-hidden>·</span>
        <button
          type="button"
          onClick={onLang}
          className="rounded-full px-2 py-1 underline-offset-4 hover:text-foreground hover:underline"
        >
          {t.lang}
        </button>
      </footer>
    </div>
  );
}

/** The heading of a step: the mark, a title and at most one line under it. */
export function StepHeading({ title, line }: { title: ReactNode; line?: ReactNode }) {
  return (
    <>
      <BrandMark className="size-12" />
      <h1 className="mt-6 text-[26px] leading-tight font-bold tracking-tight text-balance">
        {title}
      </h1>
      {line && <p className="mt-2 text-sm text-pretty text-muted-foreground">{line}</p>}
    </>
  );
}

/** A quiet text action under a step (返回, 換一個 email). */
export function TextAction({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50 disabled:hover:no-underline"
    >
      {children}
    </button>
  );
}

/** 保持登入: 只在這次, 1, 7 or 30 days, as far as the app allows. */
export function StayPicker({
  t,
  choices,
  value,
  onChange,
}: {
  t: Words;
  choices: number[];
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <fieldset className="mt-5">
      <legend className="mb-2 text-xs font-medium text-muted-foreground">{t.stay}</legend>
      <div className="grid grid-flow-col gap-1 rounded-2xl bg-muted/70 p-1">
        {choices.map((choice) => (
          <label
            key={choice}
            className="relative cursor-pointer rounded-xl px-2 py-2 text-center text-[13px] whitespace-nowrap transition-colors has-checked:bg-card has-checked:font-medium has-checked:shadow-sm focus-inset-within"
          >
            <input
              type="radio"
              name="guest-stay"
              className="sr-only"
              checked={value === choice}
              onChange={() => onChange(choice)}
            />
            {choice === 0 ? t.stayOnce : t.stayDays(Math.round(choice / 86_400))}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
