import { ArrowRight, Check } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { CSSProperties } from "react";
import type { ProviderKey } from "@/api/contract";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { cn } from "@/ui/lib/utils";
import { DelayedSpinner } from "@/ui/loading";

/**
 * The identity field's own submit button, inside the field's pill: 「下一步」 with an arrow
 * that nudges on hover, a spinner while starting, then a check.
 */
export function SendCodeButton({
  state,
  disabled,
}: {
  state: "idle" | "sending" | "sent";
  disabled: boolean;
}) {
  const reduced = useReducedMotion() ?? false;
  const swap = reduced
    ? {}
    : {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -6 },
        transition: { duration: 0.16 },
      };
  return (
    <button
      type="submit"
      disabled={disabled}
      className="group absolute inset-y-1.5 right-1.5 grid min-w-[6.75rem] place-items-center overflow-hidden rounded-xl bg-primary/[0.07] px-3.5 text-sm font-medium text-primary transition-[background-color,scale] hover:bg-primary/[0.12] focus-inset active:scale-[0.97] disabled:cursor-default"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span key={state} className="inline-flex items-center gap-1.5" {...swap}>
          {state === "sending" ? (
            <>
              <DelayedSpinner pending className="size-4" />
              下一步
            </>
          ) : state === "sent" ? (
            <>
              <Check className="size-4" aria-hidden />
              下一步
            </>
          ) : (
            <>
              下一步
              <ArrowRight
                className="-mr-0.5 size-4 transition-transform duration-300 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden
              />
            </>
          )}
        </m.span>
      </AnimatePresence>
    </button>
  );
}

const brandTint: Record<ProviderKey, string> = { github: "var(--foreground)", discord: "#5865f2" };

/**
 * GitHub / Discord as an equal pair below the email form: soft surfaces with monochrome marks
 * that take the brand colour on hover, a slight lift on hover and a press on click.
 */
export function ProviderButtons({
  providers,
  leaving,
  disabled,
  onChoose,
}: {
  providers: ProviderKey[];
  leaving: ProviderKey | null;
  disabled: boolean;
  onChoose: (provider: ProviderKey) => void;
}) {
  return (
    <div className="mt-6 grid auto-cols-fr grid-flow-col gap-3">
      {providers.map((provider) => (
        <button
          key={provider}
          type="button"
          disabled={disabled}
          onClick={() => onChoose(provider)}
          style={{ "--brand": brandTint[provider] } as CSSProperties}
          className={cn(
            "group inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-card text-sm font-medium text-foreground/85 shadow-soft transition-[translate,box-shadow,color,scale] duration-200",
            "hover:-translate-y-px hover:text-foreground hover:shadow-[0_6px_16px_-8px_rgb(25_28_24/0.25),0_1px_2px_rgb(25_28_24/0.06)]",
            "focus-inset active:translate-y-0 active:scale-[0.985]",
            "disabled:pointer-events-none disabled:opacity-60 motion-reduce:hover:translate-y-0",
          )}
        >
          {leaving === provider ? (
            <DelayedSpinner
              pending
              className="size-[18px]"
              fallback={
                <ProviderIcon provider={provider} className="size-[18px] text-foreground/70" />
              }
            />
          ) : (
            <ProviderIcon
              provider={provider}
              className="size-[18px] text-foreground/70 transition-colors group-hover:text-(--brand)"
            />
          )}
          {providerLabel[provider]}
        </button>
      ))}
    </div>
  );
}
