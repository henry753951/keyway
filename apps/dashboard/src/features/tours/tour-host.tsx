import { Check, X } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LOCATION_CHANGED, PATH_CHANGED } from "@/app/routes";
import { Button } from "@/ui/button";
import { useMediaQuery } from "@/ui/hooks/use-media-query";
import { cn } from "@/ui/lib/utils";
import { anchorsOf, onlyOptionalAfter, stepLabel, type TourDef, type TourStep } from "./model";
import { clearTour, endTour, tourEvent, useRunningTour } from "./store";

/*
 * Draws the running tour: a spotlight ring around the step's control (the page
 * stays usable: the person does the step themselves) and a note with what to do. Focus moves to
 * the control; the note is a polite live region. Nothing here decides the order: `model.ts`.
 */

const selector = (name: string) => `[data-tour~="${CSS.escape(name)}"]`;
/** How long a step's control may take to appear (a page loading, a sheet opening). */
const WAIT_MS = 10_000;
/** An optional step's control is there soon or not at all. */
const OPTIONAL_WAIT_MS = 3_000;

function shown(element: Element) {
  if (!element.isConnected || element.closest("[hidden],[inert]")) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return false;
  return getComputedStyle(element).visibility !== "hidden";
}

/** The first control on screen; the sidebar and the phone tab bar can share a name. */
export function findAnchor(names: readonly string[]): HTMLElement | null {
  for (const name of names)
    for (const element of document.querySelectorAll<HTMLElement>(selector(name)))
      if (shown(element)) return element;
  return null;
}

const dialogOpen = () =>
  document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]') !== null;

const focusable = (element: HTMLElement) =>
  element.matches("a[href], button, input, select, textarea, [tabindex], [contenteditable]");

type Box = { top: number; left: number; width: number; height: number };
const sameBox = (a: Box | null, b: Box | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height);

/** The step's control, tracked as it moves (scrolling, sheets sliding in). */
function useAnchor(step: TourStep | undefined, active: boolean) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    if (!step || !active) return;
    const names = anchorsOf(step);
    let frame = 0;
    let current: HTMLElement | null = null;
    let scrolled = false;
    const track = () => {
      const found = findAnchor(names);
      if (found !== current) {
        current = found;
        scrolled = false;
        setElement(found);
      }
      if (found && !scrolled) {
        scrolled = true;
        const rect = found.getBoundingClientRect();
        if (rect.top < 64 || rect.bottom > window.innerHeight - 96)
          found.scrollIntoView({ block: "center", behavior: "auto" });
      }
      const rect = found?.getBoundingClientRect();
      const next = rect
        ? {
            top: Math.round(rect.top),
            left: Math.round(rect.left),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          }
        : null;
      setBox((previous) => (sameBox(previous, next) ? previous : next));
    };
    // Positions follow every frame while the page is painted.
    const loop = () => {
      track();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    // Frames pause where the page is not painted; a slow check keeps the ring near its control.
    const backup = window.setInterval(track, 250);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(backup);
      setElement(null);
      setBox(null);
    };
  }, [step, active]);
  return active ? { element, box } : { element: null, box: null };
}

/** Turns the page's own events into tour events while a step waits. */
function useStepEvents(
  def: TourDef | undefined,
  step: TourStep | undefined,
  element: HTMLElement | null,
  active: boolean,
) {
  useEffect(() => {
    if (!def || !step || !active) return;
    const names = anchorsOf(step);
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest("[data-tour-note]")) return;
      for (const name of names)
        if (target.closest(selector(name))) return tourEvent({ type: "click", anchor: name });
    };
    // Every way the address changes (the app's navigation, a section's own sub-pages, back and
    // forward, a page replacing its own URL) ends up here; the poll below catches the rest.
    let lastPath = "";
    const onPath = () => {
      lastPath = window.location.pathname;
      tourEvent({ type: "path", pathname: lastPath });
    };
    // Visible and gone are states, checked a few times a second; so is the wait for the control.
    const started = performance.now();
    let seen = false;
    const poll = window.setInterval(() => {
      if (window.location.pathname !== lastPath) onPath();
      const until = step.until;
      if (until.kind === "visible" && findAnchor([until.anchor]))
        tourEvent({ type: "visible", anchor: until.anchor });
      const here = findAnchor(names);
      if (here) seen = true;
      if (until.kind === "gone" && seen && !here && !dialogOpen())
        tourEvent({ type: "gone", anchor: names[0]! });
      if (!here && def.steps.at(-1)?.until.kind !== "success") {
        // The page went ahead of the tour (a later step's control is already showing).
        const index = def.steps.indexOf(step);
        for (const later of def.steps.slice(index + 1)) {
          const found = anchorsOf(later).find((name) => findAnchor([name]));
          if (found) return tourEvent({ type: "show", anchor: found });
        }
      }
      if (!seen && performance.now() - started > (step.optional ? OPTIONAL_WAIT_MS : WAIT_MS))
        tourEvent({ type: "timeout" });
    }, 200);
    const onKey = (event: KeyboardEvent) => {
      // A panel's own Esc closes the panel first.
      if (event.key === "Escape" && !dialogOpen()) endTour();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(LOCATION_CHANGED, onPath);
    window.addEventListener(PATH_CHANGED, onPath);
    window.addEventListener("popstate", onPath);
    document.addEventListener("keydown", onKey);
    // The page may already be where this step ends (a link opened it directly).
    onPath();
    return () => {
      window.clearInterval(poll);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(LOCATION_CHANGED, onPath);
      window.removeEventListener(PATH_CHANGED, onPath);
      window.removeEventListener("popstate", onPath);
      document.removeEventListener("keydown", onKey);
    };
  }, [def, step, active]);

  // Focus goes to the control (a control, not a container such as a sheet, which handles its own).
  const form = step?.form === true;
  useEffect(() => {
    if (!active || !element || form) return;
    if (focusable(element)) {
      element.focus({ preventScroll: true });
      return;
    }
    const inner = element.querySelector<HTMLElement>("button, a[href], input, textarea, select");
    if (inner && !element.matches('[role="dialog"], [data-slot$="-content"]'))
      inner.focus({ preventScroll: true });
  }, [element, active, form]);
}

const NOTE_WIDTH = 320;
const GAP = 12;

export function TourHost() {
  const running = useRunningTour();
  const reduced = useReducedMotion();
  const phone = !useMediaQuery("(min-width: 640px)");
  const def = running?.def;
  const state = running?.state;
  const active = state?.status === "active";
  const step = def && state ? def.steps[state.index] : undefined;
  const { element, box } = useAnchor(step, active);
  useStepEvents(def, step, element, active);
  const note = useRef<HTMLDivElement>(null);
  const [noteHeight, setNoteHeight] = useState(140);
  // On phones the note sits above the tab bar, which stays usable.
  const [barHeight, setBarHeight] = useState(0);

  // The ending shows for a moment, then the tour clears.
  useEffect(() => {
    if (!state || state.status === "active") return;
    const timer = window.setTimeout(clearTour, state.status === "ended" ? 0 : 2200);
    return () => window.clearTimeout(timer);
  }, [state]);

  // The note's height decides above or below the control; it changes with the step's text.
  const placed = box !== null;
  useLayoutEffect(() => {
    if (note.current) setNoteHeight(note.current.offsetHeight);
    const bar = document.querySelector('nav[aria-label="快速導覽"]');
    setBarHeight(bar && shown(bar) ? Math.round(bar.getBoundingClientRect().height) : 0);
  }, [state, step, placed]);

  if (!def || !state || state.status === "ended") return null;
  const done = state.status === "done";
  const lost = state.status === "lost";
  const ring = active && box ? box : null;

  // Below the control when it fits, else above; on phones at the bottom, clear of the control.
  let position: { top?: number; bottom?: number; left: number } = phone
    ? { left: GAP, bottom: GAP + barHeight }
    : { left: Math.max(GAP, (window.innerWidth - NOTE_WIDTH) / 2), bottom: GAP };
  // On phones, a panel that fills the screen (a sheet) or a form gets a compact hint, clear of its
  // fields and buttons: above the panel, or above the tab bar under the form.
  const panel = ring !== null && ring.height > window.innerHeight * 0.6;
  // A sheet can be shorter than its content threshold. Keep its title and close button free.
  const inDialog = Boolean(element?.closest('[role="dialog"]'));
  const compact = active && ring !== null && phone && (panel || inDialog || step?.form === true);
  if (compact) {
    position =
      panel ||
      inDialog ||
      ring.top + ring.height > window.innerHeight - noteHeight - barHeight - 2 * GAP
        ? { left: GAP, top: GAP }
        : { left: GAP, bottom: GAP + barHeight };
  } else if (ring && !phone && step?.form) {
    // A form fills the page: the note waits in the corner, out of the fields' way.
    position = { left: window.innerWidth - NOTE_WIDTH - 2 * GAP, bottom: 2 * GAP };
  } else if (ring && !phone && ring.height > window.innerHeight * 0.6) {
    // A panel (a sheet): the note sits beside it, never over its fields.
    const before = ring.left - NOTE_WIDTH - 2 * GAP;
    const after = ring.left + ring.width + 2 * GAP;
    const top = Math.max(GAP, ring.top + GAP);
    if (before >= GAP) position = { top, left: before };
    else if (after + NOTE_WIDTH <= window.innerWidth - GAP) position = { top, left: after };
  } else if (ring && !phone) {
    const left = Math.min(
      Math.max(GAP, ring.left + ring.width / 2 - NOTE_WIDTH / 2),
      window.innerWidth - NOTE_WIDTH - GAP,
    );
    const below = ring.top + ring.height + GAP;
    position =
      below + noteHeight < window.innerHeight - GAP
        ? { top: below, left }
        : { top: Math.max(GAP, ring.top - GAP - noteHeight), left };
  } else if (
    ring &&
    phone &&
    ring.top + ring.height > window.innerHeight - noteHeight - 2 * GAP - barHeight
  ) {
    // Just above the control when it fits (the page's top stays visible), else just below it.
    const above = ring.top - GAP - noteHeight;
    position =
      above >= GAP
        ? { left: GAP, top: above }
        : {
            left: GAP,
            top: Math.min(ring.top + ring.height + GAP, window.innerHeight - noteHeight - GAP),
          };
  }

  // 下一步 before steps that may not happen here (and are not on screen) reads 完成 and ends.
  const finishing =
    active &&
    step?.until.kind === "next" &&
    onlyOptionalAfter(def, state.index) &&
    def.steps.slice(state.index + 1).every((later) => !findAnchor(anchorsOf(later)));
  const nextLabel = state.index + 1 === def.steps.length || finishing ? "完成" : "下一步";
  const onNext = () => tourEvent({ type: finishing ? "finish" : "next" });

  const fade = reduced ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const };
  return createPortal(
    <>
      {ring && (
        <div
          aria-hidden
          data-tour-ring=""
          className="pointer-events-none fixed z-[80] rounded-xl ring-2 ring-primary ring-offset-2 ring-offset-background"
          style={{
            top: ring.top - 4,
            left: ring.left - 4,
            width: ring.width + 8,
            height: ring.height + 8,
            boxShadow: step?.form ? undefined : "0 0 0 100vmax rgb(0 0 0 / 0.28)",
            transition:
              reduced || inDialog ? undefined : "top .2s, left .2s, width .2s, height .2s",
          }}
        />
      )}
      <AnimatePresence>
        <m.div
          key={done ? "done" : `${def.id}-${state.index}`}
          ref={note}
          data-tour-note=""
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={fade}
          className={cn(
            "pointer-events-auto fixed z-[81] bg-popover text-popover-foreground shadow-(--shadow-float) ring-1 ring-foreground/[0.06]",
            compact
              ? cn(
                  "flex items-center gap-2 py-1.5 pr-1.5 pl-4",
                  panel ? "rounded-full" : "rounded-2xl",
                )
              : "rounded-2xl p-4",
          )}
          style={{
            ...position,
            width: phone ? `calc(100vw - ${2 * GAP}px)` : NOTE_WIDTH,
            marginTop: compact && position.top !== undefined ? "env(safe-area-inset-top)" : 0,
            marginBottom:
              phone && position.bottom !== undefined && barHeight === 0
                ? "env(safe-area-inset-bottom)"
                : 0,
          }}
          // A click here is never a click outside an open panel (`ui/lib/outside.ts`), and never
          // reaches the page's own outside-click handlers.
          onPointerDownCapture={(event) => event.stopPropagation()}
        >
          <output aria-live="polite" className={compact ? "min-w-0 flex-1" : "block"}>
            {compact ? (
              <>
                <p className="truncate text-[14px] font-semibold">
                  <span className="font-normal text-muted-foreground">
                    {state.index + 1}/{def.steps.length} ·{" "}
                  </span>
                  {step?.title}
                </p>
                {/* Under a form there is room for the hint; above a panel, one line only. */}
                {!panel && step?.body && (
                  <p
                    aria-hidden
                    className="line-clamp-2 text-[13px] leading-snug text-muted-foreground"
                  >
                    {step.body}
                  </p>
                )}
                <span className="sr-only">
                  {stepLabel(def, state)}
                  {step?.body && `。${step.body}`}
                </span>
              </>
            ) : done ? (
              <p className="flex items-center gap-2 text-[16px] font-semibold">
                <m.span
                  initial={reduced ? false : { scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={
                    reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 26 }
                  }
                  className="grid size-6 place-items-center rounded-full bg-success text-white"
                >
                  <Check className="size-4" aria-hidden />
                </m.span>
                完成了
              </p>
            ) : lost ? (
              <p className="text-[15px]">找不到下一步，導覽已結束。</p>
            ) : (
              <>
                <p className="text-[12px] text-muted-foreground">{stepLabel(def, state)}</p>
                <p className="mt-1 text-[16px] leading-snug font-semibold">{step?.title}</p>
                {step?.body && (
                  <p className="mt-0.5 text-[14px] leading-snug text-muted-foreground">
                    {step.body}
                  </p>
                )}
                {!ring && (
                  <p className="mt-1 text-[13px] text-muted-foreground">正在等這一步出現…</p>
                )}
              </>
            )}
          </output>
          {compact && (
            <div className="flex shrink-0 items-center gap-1">
              {step?.until.kind === "next" && (
                <Button size="sm" className="rounded-full" onClick={onNext}>
                  {nextLabel}
                </Button>
              )}
              <button
                type="button"
                aria-label="結束導覽"
                onClick={endTour}
                className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          )}
          {active && !compact && (
            <div className="mt-3 flex items-center justify-end gap-1">
              <Button variant="ghost" size="sm" className="rounded-full" onClick={endTour}>
                結束導覽
              </Button>
              {step?.until.kind === "next" && (
                <Button size="sm" className="rounded-full" onClick={onNext}>
                  {nextLabel}
                </Button>
              )}
            </div>
          )}
          {lost && (
            <button
              type="button"
              aria-label="關閉"
              onClick={clearTour}
              className="absolute top-2 right-2 grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </m.div>
      </AnimatePresence>
    </>,
    document.body,
  );
}
