import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Info, Minus, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./button.js";
import { useFocusLayout } from "./focus-layout.js";
import { FocusScreen } from "./focus-screen.js";
import { cn } from "./lib/utils.js";
import { NoticeAlign } from "./page-layout.js";
import { PasskeyIcon } from "./passkey-icon.js";
import { SuccessMark } from "./success-mark.js";

/*
 * The one full-screen module (2026-12-09): every screen that takes the whole window (a signing or
 * approval ceremony, a step-up, a consent, a device approval, a result, a terminal's state) is
 * laid out, entered, left and closed here, so no two of them differ:
 *
 * - Layout: one centred column (max 560 px) with safe areas, vertically centred from 640 px; on
 *   phones the action zone is pinned at the bottom. Everything in the column is centred, notices
 *   included (`NoticeAlign`).
 * - Close: one ✕ at the top trailing corner, the same place on every screen and width, like an
 *   iOS sheet. It is the screen's exit (`exit`, or `done.onDone` once done) and Esc does the same.
 *   While a Passkey prompt is up there is no ✕: nothing can be dismissed mid-signature.
 * - Motion: the layer enters and leaves as every focus screen (`FocusScreen`: a short fade, a
 *   still copy that fades out wherever the screen is unmounted from), so 取消, ✕, Esc and 完成
 *   all leave the same way. The column's parts follow one after another; the result springs in
 *   its mark (`SuccessMark`). Under reduced motion only opacity changes.
 *
 * Hosts: a screen opened over a page is a `CeremonyOverlay` (a modal dialog: focus trap, title,
 * Esc); a route made of steps is a `CeremonyRoute` (one layer, steps swap inside it); a screen
 * inside another surface (the terminal) is a `CeremonyInline`; a `Ceremony` alone makes its own
 * layer. Apps set the backdrop once with `FullScreenProvider`.
 */

export type StagePhase = "idle" | "waiting" | "done";

export type QuietAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "destructive";
};

export type StageAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Not ready yet (still loading, or running): presses wait; a spinner only past 300 ms. */
  pending?: boolean;
  icon?: ReactNode;
  tone?: "default" | "destructive";
};

type FullScreenSettings = {
  /** Drawn behind every full-screen layer (the sign-in page's slow washes). */
  backdrop?: ReactNode;
  /** A press outside an overlay that must not close it (a guided tour's note). */
  keepOpen?: (target: EventTarget | null) => boolean;
};

const Settings = createContext<FullScreenSettings>({});

/** App-wide settings for every full-screen layer. */
export function FullScreenProvider({
  children,
  ...settings
}: FullScreenSettings & { children: ReactNode }) {
  return <Settings.Provider value={settings}>{children}</Settings.Provider>;
}

/**
 * The waiting copy every signature shares. It says Passkey, never a sensor (Touch ID, Face ID,
 * Windows Hello): which one asks is up to the device.
 */
export function passkeyWaiting(uploading: boolean) {
  return uploading
    ? { title: "正在送出…", hint: "請不要關閉這一頁" }
    : { title: "請用 Passkey 確認", hint: "依裝置的提示操作" };
}

/** The primary action's size in a full-screen column. */
export const primaryClass = "h-14 w-full rounded-full text-[16px] sm:w-72";

const ease = [0.22, 1, 0.36, 1] as const;

/** Where a stage is shown: its own layer, an overlay, a route's layer, or inside a surface. */
type Host = "layer" | "overlay" | "route" | "inline";
const HostContext = createContext<Host>("layer");

/** Inside a `CeremonyRoute`: where its persistent header (a step bar) is drawn. */
const RouteContext = createContext<{ header: HTMLElement | null } | null>(null);

/** Esc does what the exit does, unless a dialog or menu of its own is open. */
export function useCeremonyEscape(onEscape: (() => void) | undefined, enabled: boolean) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !latest.current) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      latest.current();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [enabled]);
}

/**
 * The ✕ of every full-screen screen: top trailing, inside the safe area, 44 px to press. It
 * stays put while the column scrolls (sticky in the layer, which is the scroller).
 */
export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="pointer-events-none sticky top-0 z-30 h-0" data-full-screen-close="">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="group pointer-events-auto absolute top-[calc(env(safe-area-inset-top)+0.5rem)] right-[max(0.5rem,env(safe-area-inset-right))] grid size-11 place-items-center rounded-full text-foreground/70 transition-colors select-none hover:text-foreground focus-inset"
      >
        <span className="grid size-8 place-items-center rounded-full bg-foreground/[0.07] transition-colors group-hover:bg-foreground/10 group-active:bg-foreground/15">
          <X className="size-4" strokeWidth={2.2} aria-hidden />
        </span>
      </button>
    </div>
  );
}

/**
 * The enter choreography: the section fades in (sliding from the side for a new step of the same
 * flow, rising otherwise) and its parts follow one after another: eyebrow, visual, title,
 * details, action. Nothing moves under reduced motion.
 */
function enterMotion(reduced: boolean, from?: "right" | "left") {
  if (reduced) return { section: { initial: false as const }, item: {} };
  const offset = from === "right" ? { x: 32 } : from === "left" ? { x: -32 } : { y: 10 };
  return {
    section: {
      initial: "initial",
      animate: "animate",
      variants: {
        initial: { opacity: 0, ...offset },
        animate: {
          opacity: 1,
          x: 0,
          y: 0,
          transition: { duration: 0.34, ease, staggerChildren: 0.06, delayChildren: 0.03 },
        },
      },
    },
    item: {
      variants: {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.32, ease } },
      },
    },
  };
}

/**
 * The result's choreography: the column fades in, the mark springs in and draws its check, then
 * the title, the line and 完成 follow. Nothing moves under reduced motion.
 */
function doneMotion(reduced: boolean) {
  if (reduced) return { section: { initial: false as const }, item: {} };
  return {
    section: {
      initial: "initial",
      animate: "animate",
      variants: {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.18, staggerChildren: 0.08 } },
      },
    },
    item: {
      variants: {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease } },
      },
    },
  };
}

export type CeremonyDone = {
  title: ReactNode;
  line?: ReactNode;
  /**
   * good: the success mark; pending: the mark still waiting (a signed change the machine is
   * still applying), which draws its check when it turns good; quiet: a muted mark for an
   * ending that is not a success; stop: a muted ✕.
   */
  tone?: "good" | "pending" | "quiet" | "stop";
  label?: string;
  onDone: () => void;
  quiet?: QuietAction[];
  notice?: ReactNode;
  children?: ReactNode;
};

/**
 * One full-screen screen: a hero, one sentence, at most one line, the primary action and quiet
 * secondary actions, with three phases:
 *
 * - idle: one large primary action, quiet actions below it, ✕ at the top;
 * - waiting: the Passkey prompt (a softly breathing glyph, 「請用 Passkey 確認」); the rest dims
 *   and there is no ✕;
 * - done: the success mark, one result sentence, 完成.
 */
export function Ceremony({
  phase,
  stepKey = "content",
  eyebrow,
  hero,
  title,
  lead,
  meta,
  children,
  technical,
  notice,
  problem,
  action,
  actionNode,
  quiet = [],
  exit,
  closeLabel = "關閉",
  waiting = passkeyWaiting(false),
  done,
  enterFrom,
  still = false,
}: {
  phase: StagePhase;
  /** Changes replay the short enter motion (a new step of the same ceremony). */
  stepKey?: string;
  /** A step of a multi-step flow slides in from this side (in sync with its progress bar). */
  enterFrom?: "right" | "left";
  /**
   * No enter motion: this replaces a placeholder of the same step already on screen (the same
   * layout, now loaded), so it must not fade or slide in again.
   */
  still?: boolean;
  /** Where this is (「存取請求 · 23 小時後失效」). */
  eyebrow?: ReactNode;
  /** The focal visual: who and what. */
  hero?: ReactNode;
  /** The one sentence of what happens. */
  title: ReactNode;
  /** A quiet line right under it. */
  lead?: ReactNode;
  /** Choices that belong to the sentence (the duration chip). */
  meta?: ReactNode;
  /** Secondary details, subordinate to the sentence. */
  children?: ReactNode;
  /** Behind 「技術細節」: for people who compare fingerprints. */
  technical?: ReactNode;
  /** A warning right above the action; centred like the rest of the column. */
  notice?: ReactNode;
  /** What went wrong, one line right under the action (which is then the fix). */
  problem?: ReactNode;
  action?: StageAction;
  /** A primary control that is not a button (press and hold). */
  actionNode?: ReactNode;
  /** Quiet secondary actions below the primary one (拒絕, 用其他裝置核准). Never the exit: ✕ is. */
  quiet?: QuietAction[];
  /** The side-effect-free exit: the ✕ and Esc while idle. */
  exit?: () => void;
  /** The ✕'s accessible name (「取消」, 「返回」); 「關閉」 unless said. */
  closeLabel?: string;
  /**
   * The waiting screen. `icon` replaces the Passkey mark when nothing asks for a Passkey (this
   * browser signing, another device approving); `cancel` is the one way out of a long wait.
   */
  waiting?: {
    title: string;
    hint: string;
    icon?: ReactNode;
    cancel?: { label: string; onClick: () => void };
  };
  done?: CeremonyDone;
}) {
  const host = useContext(HostContext);
  const settings = useContext(Settings);
  const ownLayer = host === "layer";
  // A route page asks the shell for the focus layout and handles Esc; the overlay's dialog does
  // both; an inline stage leaves the surface around it alone.
  useFocusLayout(host === "layer" || host === "route");
  const close = phase === "done" ? done?.onDone : phase === "idle" ? exit : undefined;
  useCeremonyEscape(close, host !== "overlay");
  const reduced = Boolean(useReducedMotion());
  const { section: enter, item } = enterMotion(reduced || still, enterFrom);
  const ending = doneMotion(reduced);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusKey = phase === "done" ? "done" : stepKey;
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [focusKey]);
  const wrap = host === "overlay" ? dialogTitle : (node: ReactNode) => node;
  const finished = phase === "done" && done;

  const body = (
    <NoticeAlign value="center">
      <div
        className={cn(
          "relative flex flex-col",
          host === "route" || host === "inline" ? "min-h-full flex-1" : "min-h-dvh",
        )}
      >
        {close && <CloseButton label={phase === "done" ? "關閉" : closeLabel} onClick={close} />}
        {(ownLayer || host === "overlay") && settings.backdrop}
        <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col px-6 pt-[var(--ceremony-top,calc(3.5rem+env(safe-area-inset-top)))] sm:justify-center-safe sm:py-16">
          {finished ? (
            <m.section
              key={`done-${stepKey}`}
              {...ending.section}
              aria-live="polite"
              className="flex w-full flex-col items-center text-center"
            >
              {eyebrow && (
                <m.div {...ending.item} className="mb-8 text-[13px] text-muted-foreground">
                  {eyebrow}
                </m.div>
              )}
              <Mark tone={finished.tone ?? "good"} />
              <m.div {...ending.item} className="mt-8 w-full">
                {wrap(
                  <h1
                    ref={heading}
                    tabIndex={-1}
                    className="text-[28px] leading-[1.25] font-semibold tracking-tight text-balance [overflow-wrap:anywhere] outline-none sm:text-[32px]"
                  >
                    {/* A title that changes in place (套用中… → 已生效) fades, the heading stays. */}
                    <m.span
                      key={typeof finished.title === "string" ? finished.title : "title"}
                      initial={reduced ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.24 }}
                      className="inline-block"
                    >
                      {finished.title}
                    </m.span>
                  </h1>,
                )}
              </m.div>
              {finished.line && (
                <m.p
                  {...ending.item}
                  className="mt-3 w-full text-[16px] leading-relaxed text-pretty [overflow-wrap:anywhere] text-muted-foreground"
                >
                  {finished.line}
                </m.p>
              )}
              {finished.children && (
                <m.div {...ending.item} className="mt-10 grid w-full gap-8">
                  {finished.children}
                </m.div>
              )}
            </m.section>
          ) : (
            <m.section
              key={stepKey}
              {...enter}
              aria-busy={phase === "waiting" || undefined}
              className="flex flex-col items-center text-center"
            >
              {/* While signing, the column dims (on inner elements: motion owns the items'
                  opacity); the Passkey glyph below is the one focal object. */}
              <div
                className={cn(
                  "flex w-full flex-col items-center [&>*>*]:transition-opacity [&>*>*]:duration-300",
                  phase === "waiting" && "pointer-events-none select-none [&>*>*]:opacity-40",
                )}
              >
                {eyebrow && (
                  <m.div {...item} className="mb-8 text-[13px] text-muted-foreground">
                    {eyebrow}
                  </m.div>
                )}
                {hero && (
                  <m.div {...item} data-hero className="flex w-full justify-center">
                    {hero}
                  </m.div>
                )}
                <m.div {...item} className={cn("w-full", hero && "mt-9")}>
                  {wrap(
                    <h1
                      ref={heading}
                      tabIndex={-1}
                      className="text-[26px] leading-[1.3] font-semibold tracking-tight text-balance outline-none sm:text-[30px]"
                    >
                      {title}
                    </h1>,
                  )}
                  {lead && (
                    <p className="mt-2 text-[15px] leading-relaxed text-pretty text-muted-foreground">
                      {lead}
                    </p>
                  )}
                </m.div>
                {meta && (
                  <m.div {...item} className="mt-5">
                    {meta}
                  </m.div>
                )}
                {children && (
                  <m.div {...item} className="mt-10 grid w-full gap-8">
                    {children}
                  </m.div>
                )}
                {technical && (
                  <m.div {...item} className="w-full">
                    <Technical>{technical}</Technical>
                  </m.div>
                )}
              </div>
            </m.section>
          )}

          <div className="sticky bottom-0 z-10 mt-auto -mx-6 bg-linear-to-t from-background from-75% to-transparent px-6 pt-10 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:mt-12 sm:bg-none sm:p-0">
            {/* No exit animation: the quiet actions must be gone the moment a signature starts. */}
            {phase === "waiting" ? (
              <m.output
                key="waiting"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col items-center gap-3 text-center"
              >
                <PasskeyGlyph reduced={reduced} icon={waiting.icon} />
                <p className="text-[17px] font-semibold">{waiting.title}</p>
                <p className="text-[14px] text-muted-foreground">{waiting.hint}</p>
                {waiting.cancel && (
                  <button
                    type="button"
                    className="mt-1 h-11 rounded-full px-5 text-[15px] font-medium text-muted-foreground hover:text-foreground focus-inset"
                    onClick={waiting.cancel.onClick}
                  >
                    {waiting.cancel.label}
                  </button>
                )}
              </m.output>
            ) : (
              <m.div
                key={finished ? `done-${stepKey}` : `idle-${stepKey}`}
                initial={reduced || still ? false : { opacity: 0, y: 8 }}
                // A failed signature comes back here with its error: one short shake, then still.
                animate={
                  !finished && problem && !reduced
                    ? { opacity: 1, y: 0, x: [0, -8, 7, -4, 3, 0] }
                    : { opacity: 1, y: 0, x: 0 }
                }
                transition={{
                  duration: 0.3,
                  ease,
                  delay: reduced ? 0 : finished ? 0.3 : problem ? 0 : 0.2,
                  x: { duration: 0.36, ease: "easeOut" },
                }}
                className="flex flex-col items-center gap-3"
              >
                {(finished ? finished.notice : notice) && (
                  <div className="mb-2 flex w-full justify-center">
                    {finished ? finished.notice : notice}
                  </div>
                )}
                {finished ? (
                  <Button className={primaryClass} onClick={finished.onDone}>
                    {finished.label ?? "完成"}
                  </Button>
                ) : (
                  (actionNode ??
                  (action && (
                    <Button
                      data-tour="ceremony-action"
                      className={primaryClass}
                      variant={action.tone === "destructive" ? "destructive" : "default"}
                      disabled={action.disabled}
                      pending={action.pending}
                      onClick={action.onClick}
                    >
                      {action.icon}
                      {action.label}
                    </Button>
                  )))
                )}
                {!finished && problem && (
                  <p
                    role="alert"
                    className="max-w-sm text-center text-[14px] text-pretty text-destructive"
                  >
                    {problem}
                  </p>
                )}
                <QuietRow items={finished ? (finished.quiet ?? []) : quiet} />
              </m.div>
            )}
          </div>
        </div>
      </div>
    </NoticeAlign>
  );
  return ownLayer ? <FullScreenLayer>{body}</FullScreenLayer> : body;
}

/**
 * A route made of several steps (enroll, a device link, a request): one layer for the whole
 * route, so moving between steps swaps the column inside it instead of closing one layer and
 * fading in another. The layer holds the backdrop and a header slot (`CeremonyHeader`) that
 * stays put while steps slide.
 */
export function CeremonyRoute({ children }: { children: ReactNode }) {
  useFocusLayout();
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const { backdrop } = useContext(Settings);
  return (
    <FullScreenLayer>
      <div className="relative flex min-h-full flex-col">
        {backdrop}
        <div
          ref={setHeader}
          className="peer flex justify-center px-16 pt-[calc(1.5rem+env(safe-area-inset-top))] empty:hidden"
        />
        <div className="flex flex-1 flex-col peer-[:not(:empty)]:[--ceremony-top:1.75rem]">
          <HostContext.Provider value="route">
            <RouteContext.Provider value={{ header }}>{children}</RouteContext.Provider>
          </HostContext.Provider>
        </div>
      </div>
    </FullScreenLayer>
  );
}

/** Content for the route's header slot; it stays mounted (and still) across step changes. */
export function CeremonyHeader({ children }: { children: ReactNode }) {
  const header = useContext(RouteContext)?.header;
  return header ? createPortal(children, header) : null;
}

/**
 * A full-screen screen over the current page, as a modal dialog. `onCancel` is the exit (and
 * Esc). While `busy`, nothing dismisses it.
 */
export function CeremonyOverlay({
  open,
  busy,
  onCancel,
  children,
}: {
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  const { keepOpen } = useContext(Settings);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Esc while signing does nothing; otherwise it closes through onOpenChange (the exit).
          onEscapeKeyDown={(event) => busy && event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => keepOpen?.(event.target) && event.preventDefault()}
          asChild
        >
          <FocusScreen fade className={layerClass("z-50 outline-none")}>
            <HostContext.Provider value="overlay">{children}</HostContext.Provider>
          </FocusScreen>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * A full-screen screen inside another surface (the terminal under its bar): the same column,
 * close button and motion, filling the surface instead of the window. It fades in and out with
 * its surface's state; nothing behind it shows through.
 */
export function CeremonyInline({
  show,
  see,
  children,
}: {
  show: boolean;
  /** The surface stays faintly visible behind (a dropped terminal keeps its last output). */
  see?: boolean;
  children: ReactNode;
}) {
  const reduced = Boolean(useReducedMotion());
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.div
          key="inline"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.12 : 0.22, ease }}
          className={cn(
            "absolute inset-0 z-20 flex flex-col overflow-x-hidden overflow-y-auto overscroll-contain",
            see ? "bg-background/85 backdrop-blur-[2px]" : "bg-background",
          )}
        >
          <HostContext.Provider value="inline">{children}</HostContext.Provider>
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * A full-screen screen that is not a ceremony (a result, a problem, the sign-in's welcome): the
 * same layer, ✕ and centred column, with content of its own. `onClose` is the ✕ and Esc.
 */
export function FullScreen({
  onClose,
  closeLabel = "關閉",
  label,
  children,
}: {
  onClose?: () => void;
  closeLabel?: string;
  /** The layer's accessible name, when its content has no heading. */
  label?: string;
  children: ReactNode;
}) {
  const host = useContext(HostContext);
  const { backdrop } = useContext(Settings);
  useFocusLayout(host === "layer");
  useCeremonyEscape(onClose, host !== "overlay");
  const body = (
    <NoticeAlign value="center">
      <div
        aria-label={label}
        className={cn(
          "relative flex flex-col",
          host === "layer" || host === "overlay" ? "min-h-dvh" : "min-h-full flex-1",
        )}
      >
        {onClose && <CloseButton label={closeLabel} onClick={onClose} />}
        {(host === "layer" || host === "overlay") && backdrop}
        <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col items-center justify-center-safe px-6 py-[calc(3.5rem+env(safe-area-inset-top))] text-center">
          {children}
        </div>
      </div>
    </NoticeAlign>
  );
  return host === "layer" ? <FullScreenLayer>{body}</FullScreenLayer> : body;
}

const layerClass = (extra: string) =>
  cn("fixed inset-0 overflow-x-hidden overflow-y-auto overscroll-contain bg-background", extra);

/**
 * A screen's own layer: in <body>, out of the page transition's transform, entering and leaving
 * as every focus screen does, revealing the shell that never moved. Inside an overlay, the
 * overlay is the layer.
 */
function FullScreenLayer({ children }: { children: ReactNode }) {
  const host = useContext(HostContext);
  if (host !== "layer") return children;
  return createPortal(
    <FocusScreen fade role="presentation" className={layerClass("z-40")}>
      <HostContext.Provider value="route">{children}</HostContext.Provider>
    </FocusScreen>,
    document.body,
  );
}

/** The overlay's heading as its dialog title. */
export const dialogTitle = (heading: ReactNode) => (
  <DialogPrimitive.Title asChild>{heading}</DialogPrimitive.Title>
);

function QuietRow({ items }: { items: QuietAction[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-1">
      {items.map((item) => (
        <Button
          key={item.label}
          type="button"
          variant="ghost"
          className={cn(
            "h-11 rounded-full px-4 text-[15px]",
            item.tone === "destructive"
              ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          {item.label}
        </Button>
      ))}
    </div>
  );
}

/** 「技術細節」: closed by default, quiet, keyboard-native (<details>). */
function Technical({ children }: { children: ReactNode }) {
  return (
    <details className="group mt-8 w-full text-left">
      <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-full px-3 py-2 text-[13px] text-muted-foreground hover:text-foreground focus-inset [&::-webkit-details-marker]:hidden">
        <Info className="size-3.5" aria-hidden />
        技術細節
      </summary>
      <div className="mt-3 grid gap-2 text-center text-[13px] text-muted-foreground">
        {children}
      </div>
    </details>
  );
}

/**
 * The waiting prompt: one glyph on the plain surface. It settles in with a spring, then breathes
 * slowly (±3 %, 1.6 s) while the system Passkey prompt is up. Still under reduced motion.
 */
function PasskeyGlyph({ reduced, icon }: { reduced: boolean; icon?: ReactNode }) {
  return (
    <m.span
      aria-hidden
      className="mb-1 grid size-16 place-items-center rounded-[22px] bg-primary text-primary-foreground"
      initial={reduced ? false : { scale: 0.86, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 520, damping: 32 }}
    >
      <m.span
        className="grid place-items-center"
        animate={reduced ? undefined : { scale: [1, 1.03, 1], opacity: [1, 0.88, 1] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
      >
        {icon ?? <PasskeyIcon className="size-8" strokeWidth={1.7} />}
      </m.span>
    </m.span>
  );
}

/** The ending's mark: the success mark, or a still muted one for an ending that is not a success. */
function Mark({ tone }: { tone: "good" | "pending" | "quiet" | "stop" }) {
  if (tone === "quiet" || tone === "stop") {
    const Icon = tone === "stop" ? X : Minus;
    return (
      <span
        aria-hidden
        className="grid size-20 place-items-center rounded-full bg-foreground/[0.06] text-foreground/60"
      >
        <Icon className="size-8" strokeWidth={2} />
      </span>
    );
  }
  return <SuccessMark pending={tone === "pending"} />;
}
