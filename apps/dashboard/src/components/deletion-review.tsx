import { Loader2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState, type ReactNode } from "react";
import { HoldButton } from "@/components/hold-button";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

type Phase = "idle" | "working" | "done";

/**
 * A deletion that may take other data with it (README "Confirmations"): what goes and what
 * stays, any choices in between, then — when `hold` — a second step to press and hold.
 * Without `hold` it is one confirmation. Deleting is never blocked here.
 */
export function DeletionReview({
  open,
  onOpenChange,
  title,
  removed,
  kept,
  children,
  hold,
  summary,
  confirmLabel,
  verb = "刪除",
  removedHeading,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  removed: string[];
  kept: string[];
  /** Choices that change the lists, e.g. also deleting something linked. */
  children?: ReactNode;
  hold: boolean;
  /** The hold step's one-line restatement of what goes. */
  summary?: string;
  confirmLabel: string;
  /** What the action is called in the dialog's own words: 刪除, or 撤銷 for a credential. */
  verb?: string;
  /** The heading over `removed`; 一起刪除 by default. */
  removedHeading?: string;
  /** True when it worked; the dialog then closes. */
  onDelete: () => Promise<boolean>;
}) {
  const reduced = Boolean(useReducedMotion());
  const [step, setStep] = useState<"review" | "hold">("review");
  const [phase, setPhase] = useState<Phase>("idle");
  const [early, setEarly] = useState(false);
  const busy = phase !== "idle";
  // Closing starts the next opening from the review again.
  const close = () => {
    onOpenChange(false);
    setStep("review");
    setPhase("idle");
    setEarly(false);
  };

  async function commit() {
    setPhase("working");
    if (await onDelete()) {
      setPhase("done");
      await new Promise((resolve) => setTimeout(resolve, reduced ? 200 : 500));
      close();
    } else setPhase("idle");
  }

  const motionProps = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, x: 16, filter: "blur(4px)" },
        animate: { opacity: 1, x: 0, filter: "blur(0px)" },
        exit: { opacity: 0, x: -16, filter: "blur(4px)" },
      };
  const transition = { duration: reduced ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => !busy && (next ? onOpenChange(true) : close())}
    >
      <AlertDialogContent className="overflow-x-hidden sm:max-w-[28rem]">
        <AnimatePresence mode="popLayout" initial={false}>
          <m.div key={step} {...motionProps} transition={transition} className="grid gap-5">
            <AlertDialogHeader>
              <AlertDialogTitle className="break-words">{title}</AlertDialogTitle>
              <AlertDialogDescription id="deletion-review-description">
                {step === "hold"
                  ? `按住按鈕約 1 秒${verb}，放開就取消。鍵盤可按住空白鍵或 Enter。`
                  : `${verb}後無法復原。`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {step === "review" ? (
              <div className="grid gap-4">
                <Lines
                  heading={removedHeading ?? `一起${verb}`}
                  lines={removed}
                  dot="bg-destructive"
                />
                <Lines heading="保留" lines={kept} dot="bg-muted-foreground/40" muted />
                {children}
              </div>
            ) : (
              <div className="grid gap-2 text-[15px] leading-relaxed">
                <p>{summary ?? `上面\u00a0${removed.length}\u00a0項會一起${verb}。`}</p>
                {early && (
                  <output className="block text-sm text-destructive">
                    放開了，沒有{verb}。要按住到填滿。
                  </output>
                )}
              </div>
            )}
          </m.div>
        </AnimatePresence>
        <AlertDialogFooter>
          {step === "review" ? (
            <>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => (hold ? setStep("hold") : void commit())}
              >
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                {hold ? `繼續${verb}` : confirmLabel}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                className="text-muted-foreground hover:text-foreground"
                disabled={busy}
                onClick={() => setStep("review")}
              >
                返回
              </Button>
              <HoldButton
                verb={verb}
                status={phase}
                describedBy="deletion-review-description"
                reduced={reduced}
                onEarlyRelease={() => setEarly(true)}
                onConfirm={() => void commit()}
              />
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Lines({
  heading,
  lines,
  dot,
  muted,
}: {
  heading: string;
  lines: string[];
  dot: string;
  muted?: boolean;
}) {
  if (!lines.length) return null;
  return (
    <section className="grid gap-1.5" aria-label={heading}>
      <h3 className="text-xs font-medium text-muted-foreground">{heading}</h3>
      <ul className="grid gap-1.5 text-[15px] leading-relaxed">
        {lines.map((line) => (
          <li key={line} className={cn("flex gap-2.5", muted && "text-muted-foreground")}>
            <span aria-hidden className={cn("mt-[0.6em] size-1.5 shrink-0 rounded-full", dot)} />
            <span className="min-w-0">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
