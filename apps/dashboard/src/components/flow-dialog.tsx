import { XIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/*
 * A task of a few steps in one dialog (新增應用, 連接 NAS): the dialog keeps its frame, the step
 * changes inside it. The footer holds the step's own actions (back, the primary action); a
 * step with unsaved input asks before it closes or changes.
 *
 *   <FlowDialog open onClose={close} title="連接 NAS" stepKey={step}
 *     steps={["位址", "帳號", "確認"]} current={step}>
 *     {step === 0 && <AddressFields />}
 *     <FlowFooter>
 *       <Button variant="ghost" onClick={back}>上一步</Button>
 *       <Button pending={saving} onClick={next}>下一步</Button>
 *     </FlowFooter>
 *   </FlowDialog>
 */

type FlowContextValue = {
  footer: HTMLElement | null;
  scrollTop: () => void;
  /** The current step has unsaved input: closing or leaving asks first. */
  setDirty: (dirty: boolean) => void;
  /** Runs `then` now, or after the user confirms discarding the input. */
  leave: (then: () => void) => void;
};

const FlowContext = createContext<FlowContextValue | null>(null);

/** Inside a FlowDialog: its footer, scroll and unsaved-input guard; null on a page. */
export const useFlowDialog = () => useContext(FlowContext);

export function FlowDialog({
  open,
  onClose,
  title,
  info,
  description,
  steps,
  current,
  stepKey,
  children,
  avoidKeyboard = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  info?: ReactNode;
  /** Read by screen readers only; the visible text is the step title. */
  description?: string;
  /** Step titles, drawn as a quiet line under the title. */
  steps?: readonly string[];
  /** The index of the current step in `steps`. */
  current?: number;
  /** Changes with every step: the step starts at the top, with focus on the dialog. */
  stepKey: string | number;
  children: ReactNode;
  /** Off by default: a flow scrolls its own focused field into view inside the dialog. */
  avoidKeyboard?: boolean;
}) {
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const reduced = useReducedMotion();

  const leave = useCallback((then: () => void) => {
    if (dirty.current) setPending(() => then);
    else then();
  }, []);

  const api = useMemo<FlowContextValue>(
    () => ({
      footer,
      scrollTop: () => body.current?.scrollTo({ top: 0, behavior: "instant" }),
      setDirty: (value) => {
        dirty.current = value;
      },
      leave,
    }),
    [footer, leave],
  );

  // A new step starts at the top, with focus on the dialog (Tab then walks the new step).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    body.current?.scrollTo({ top: 0, behavior: "instant" });
    content.current?.focus({ preventScroll: true });
  }, [stepKey]);

  const stepTitle = steps && current !== undefined ? steps[current] : undefined;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && leave(onClose)}>
      <DialogContent
        ref={content}
        surface="adaptive"
        avoidKeyboard={avoidKeyboard}
        showCloseButton={false}
        className="flow-dialog gap-0 p-0"
        // Focus the dialog itself: on phones the first field would bring up the keyboard.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus({ preventScroll: true });
        }}
      >
        <header className="relative flex min-h-14 shrink-0 items-center gap-1 pt-3 pr-3 pb-2 pl-6 sm:pt-4 sm:pr-4 sm:pl-6">
          <span
            aria-hidden
            className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-muted sm:hidden"
          />
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[17px] leading-snug font-semibold">
              {title}
              {info && <InfoTip label={title}>{info}</InfoTip>}
            </DialogTitle>
            {stepTitle && (
              <p className="mt-0.5 text-[13px] text-muted-foreground" aria-live="polite">
                {stepTitle}
                {steps && current !== undefined && (
                  <span className="sr-only">
                    ，第 {current + 1} 步，共 {steps.length} 步
                  </span>
                )}
              </p>
            )}
          </div>
          {description && <DialogDescription className="sr-only">{description}</DialogDescription>}
          <button
            type="button"
            onClick={() => leave(onClose)}
            className="relative ml-1 grid size-8 shrink-0 place-items-center rounded-full bg-muted/80 text-muted-foreground transition-colors before:absolute before:inset-[-6px] before:content-[''] hover:bg-muted hover:text-foreground focus-inset [&_svg]:size-4"
          >
            <XIcon aria-hidden />
            <span className="sr-only">關閉</span>
          </button>
        </header>
        {steps && current !== undefined && (
          <div aria-hidden className="flex gap-1.5 px-6 pb-3">
            {steps.map((step, index) => (
              <span
                key={step}
                className={
                  "h-1 flex-1 rounded-full transition-colors duration-200 " +
                  (index <= current ? "bg-foreground/70" : "bg-muted")
                }
              />
            ))}
          </div>
        )}
        <div
          ref={body}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-1 pb-4 sm:px-6"
        >
          <FlowContext.Provider value={api}>
            <m.div
              key={stepKey}
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {children}
            </m.div>
          </FlowContext.Provider>
        </div>
        <div
          ref={setFooter}
          className="shrink-0 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] empty:hidden sm:px-6 sm:pb-5"
        />
      </DialogContent>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(next) => !next && setPending(null)}
        title="放棄已填的內容？"
        description="離開後不會保存。"
        cancelLabel="繼續編輯"
        confirmLabel="放棄"
        destructive
        onConfirm={() => {
          const then = pending;
          setPending(null);
          dirty.current = false;
          then?.();
        }}
      />
    </Dialog>
  );
}

/**
 * The step's actions, in the dialog's footer (first the way back, the primary action last).
 * Outside a FlowDialog they stay where they are.
 */
export function FlowFooter({ children }: { children: ReactNode }) {
  const flow = useFlowDialog();
  if (!flow) return <>{children}</>;
  return flow.footer ? createPortal(children, flow.footer) : null;
}
