import { XIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  memo,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "./confirm-dialog.js";
import { InfoTip } from "./info-tip.js";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog.js";

/**
 * A task of a few steps in the shared Dialog (新增應用, 2026-12-06): a centred card on tablets
 * and desktops, a full-height sheet on phones. One size for every step; a header with the
 * title (and its ⓘ), a scrolling body and a footer that the current step fills
 * (`FlowFooter`, or a form's `SaveBar`).
 *
 * The sheet stays still when a software keyboard opens (`avoidKeyboard={false}`): the body pads
 * by the keyboard's height, so the focused field scrolls above it inside the body.
 *
 * Closing (✕, Esc, a tap outside) asks first while a step has input (`useFlowDialog().setDirty`);
 * so does `leave`, for a step's own way out (上一步 back to an earlier screen).
 */
type FlowApi = {
  /** The footer's slot. */
  footer: HTMLElement | null;
  /** Scrolls the body to the top (a new step). */
  scrollTop: () => void;
  /** The current step has input that leaving would lose. */
  setDirty: (dirty: boolean) => void;
  /** Runs `then` now, or after 「放棄」 while there is input. */
  leave: (then: () => void) => void;
};

const FlowContext = createContext<FlowApi | null>(null);

/** Inside a FlowDialog: its footer, scroll and unsaved-input guard; null on a page. */
export const useFlowDialog = () => useContext(FlowContext);

export function FlowDialog({
  open,
  onClose,
  title,
  info,
  description,
  actions,
  steps,
  current,
  stepKey,
  tour,
  children,
}: {
  open: boolean;
  /** Close the task (after the guard). */
  onClose: () => void;
  title: string;
  /** The title's ⓘ. */
  info?: ReactNode;
  /** For screen readers: what the dialog is for. */
  description: string;
  /** Before the ✕: e.g. a 說明 button. */
  actions?: ReactNode;
  /** Changes when the step changes: the body scrolls to the top and takes focus. */
  steps?: readonly string[];
  current?: number;
  stepKey: string | number;
  /** A `data-tour` anchor on the dialog. */
  tour?: string;
  children: ReactNode;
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
  const api = useMemo<FlowApi>(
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
    if (!open) {
      dirty.current = false;
      first.current = true;
      return;
    }
    if (first.current) {
      first.current = false;
      return;
    }
    body.current?.scrollTo({ top: 0, behavior: "instant" });
    content.current?.focus({ preventScroll: true });
  }, [stepKey, open]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && leave(onClose)}>
      <DialogContent
        ref={content}
        surface="adaptive"
        avoidKeyboard={false}
        showCloseButton={false}
        data-tour={tour}
        className="flow-dialog"
        // Focus the dialog itself: on phones the first field would bring up the keyboard.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus({ preventScroll: true });
        }}
      >
        <FlowStep open={open}>
          <header className="relative flex min-h-14 shrink-0 items-center gap-1 pt-3 pr-3 pb-2 pl-5 sm:pt-4 sm:pr-4 sm:pl-6">
            {/* The grab handle of a phone's sheet. */}
            <span
              aria-hidden
              className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-muted sm:hidden"
            />
            <DialogTitle className="min-w-0 flex-1 text-[17px] leading-snug font-semibold">
              {title}
              {info && <InfoTip label={title}>{info}</InfoTip>}
            </DialogTitle>
            <DialogDescription className="sr-only">{description}</DialogDescription>
            {actions}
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
            <div className="px-6 pb-3">
              <p aria-live="polite" className="mb-1 text-[13px] text-muted-foreground">
                {steps[current]} · {current + 1} / {steps.length}
              </p>
              <div className="flex gap-1.5" aria-hidden>
                {steps.map((step, i) => (
                  <span
                    key={step}
                    className={
                      i <= current
                        ? "h-1 flex-1 rounded-full bg-primary"
                        : "h-1 flex-1 rounded-full bg-muted"
                    }
                  />
                ))}
              </div>
            </div>
          )}
          <div
            ref={body}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-1 pb-4 sm:px-6"
          >
            <FlowContext.Provider value={api}>
              {/* A new step only enters (UI-PATTERNS §5): a fast 下一步 never leaves a blank. */}
              <m.div
                key={stepKey}
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
              >
                {children}
              </m.div>
            </FlowContext.Provider>
            {/* Room to scroll the last field above a software keyboard (the sheet stays still). */}
            <div aria-hidden className="h-(--keyboard-inset)" />
          </div>
          <div
            ref={setFooter}
            className="shrink-0 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] empty:hidden sm:px-6 sm:pb-5"
          />
        </FlowStep>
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
  if (!flow) return children;
  return flow.footer ? createPortal(children, flow.footer) : null;
}

// Route changes can clear the form immediately. Keep its last committed content
// until Radix unmounts the surface, including when a close is interrupted.
const FlowStep = memo(
  function FlowStep({ children }: { open: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_, next) => !next.open,
);
