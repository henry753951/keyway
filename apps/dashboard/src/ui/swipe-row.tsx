import { Check, Trash2, type LucideIcon } from "lucide-react";
import {
  animate,
  m,
  useDragControls,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type PanInfo,
} from "motion/react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip.js";
import { cn } from "./lib/utils.js";

/** One revealed button's width. */
export const ACTION_WIDTH = 88;
/** A row opened by a swipe closes the one opened before it. */
const OPEN_EVENT = "keyway:swipe-open";
/** iOS's swipe springs: quick, no bounce on open, a little on the way back. */
const SPRING = { type: "spring", stiffness: 520, damping: 46, mass: 0.9 } as const;

/** Another action revealed beside the primary one (標為已讀…), left of it. */
export type SwipeAction = { label: string; onAction: () => void; className?: string };

/**
 * The trailing action a full swipe runs (and the hover button's): 刪除 by default. A reversible
 * one (封存, 移除…) names itself and takes `tone: "primary"`, so only deleting is red.
 */
export type SwipePrimary = {
  label: string;
  /** The hover and keyboard button's icon (a trash can by default). */
  icon?: LucideIcon;
  tone?: "destructive" | "primary";
};
const DELETE: SwipePrimary = { label: "刪除", icon: Trash2, tone: "destructive" };

/**
 * Where a swipe settles when the finger lifts (docs/UI-PATTERNS.md §3), as iOS Mail decides:
 * - past `full` of the row (or flung hard past the buttons): the primary action (刪除) runs;
 * - past half the buttons, or flung left: the buttons stay open;
 * - else it closes (a fling right always closes).
 */
export function settle({
  offset,
  velocity,
  open,
  full,
}: {
  /** The row's position (negative: moved left). */
  offset: number;
  /** px/s, negative to the left. */
  velocity: number;
  /** The buttons' total width. */
  open: number;
  /** How far a full swipe reaches (px). */
  full: number;
}): "commit" | "open" | "closed" {
  if (-offset >= full || (velocity < -1800 && -offset > open)) return "commit";
  if (velocity > 300) return "closed";
  if (velocity < -300 || -offset > open / 2) return "open";
  return "closed";
}

/**
 * What a click inside the row does:
 * - after a swipe it is swallowed (a swipe is not a tap);
 * - on an open row, a revealed button gets it; anywhere else it only closes the row;
 * - in 編輯 it selects the row;
 * - else it reaches the row.
 */
export function tapIntent({
  moved,
  open,
  selecting,
  onAction,
}: {
  moved: boolean;
  open: boolean;
  selecting: boolean;
  /** The click is on one of the revealed buttons. */
  onAction: boolean;
}): "pass" | "swallow" | "close" | "select" {
  if (moved) return "swallow";
  if (open) return onAction ? "pass" : "close";
  if (selecting) return "select";
  return "pass";
}

/**
 * A list row with swipe actions, the iOS way (docs/UI-PATTERNS.md §3):
 * - on touch, the row follows the finger left to show 刪除 (or `primary`, e.g. 封存, and any
 *   other `actions`) under it; a full swipe runs it, a partial one stays open or closes by
 *   distance and speed; the row is
 *   opaque throughout, and the page still scrolls vertically (the axis locks on the first move);
 * - with a mouse or keyboard, a trash button (`primary.icon`) after the row's value, shown on
 *   hover or focus, with the tooltip 「刪除」 (`primary.label`; screen readers always have it);
 * - in 編輯 (`selecting`), a check circle on the leading edge and a tap selects the row.
 * Deleting, two ways:
 * - undoable (no `confirmDelete`): the row slides out and closes the gap, then `onDelete` runs
 *   (the list hides it and offers 復原);
 * - confirm first (`confirmDelete`, e.g. a `DeletionReview`): a full swipe or the trash button
 *   asks while the row stays (a full swipe snaps it closed, a tapped 刪除 stays revealed); only
 *   when the answer is yes does the row slide out and close, then `onDelete` lets the list drop
 *   it. No keeps the row as it was (closed).
 * A list that keeps the row anyway (a failed delete) gets it back once `onDelete` settles.
 *
 * `children` is the row itself (a `NavigationRow as="div"`); this draws the `li` around it. The
 * sliding layer owns the row's look (one tint over the whole row, one separator), so nothing
 * is drawn in pieces; the row's own tint and hairline are turned off inside it.
 */
export function SwipeRow({
  children,
  name,
  onDelete,
  confirmDelete,
  actions = [],
  primary = DELETE,
  selecting = false,
  selected = false,
  onSelectedChange,
  inset = 60,
}: {
  children: ReactNode;
  /** What the row is, for the buttons' names (「刪除通知：…」, 「封存通知：…」). */
  name: string;
  /**
   * After the row has left: the list drops it (or archives it: whatever `primary` names). A promise (a refetch) is awaited before a row the
   * list kept is shown again.
   */
  onDelete: () => void | Promise<unknown>;
  /**
   * Asks before deleting (the consumer's review); true once the item is deleted, false when the
   * person cancels. The row stays in place until it resolves.
   */
  confirmDelete?: () => Promise<boolean>;
  actions?: SwipeAction[];
  /** The trailing action: 刪除 (red) unless the list names another, e.g. 封存. */
  primary?: SwipePrimary;
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Where the row's text starts (padding, leading icon, gap): the separator starts there. */
  inset?: number;
}) {
  const reduced = useReducedMotion() ?? false;
  const x = useMotionValue(0);
  const drag = useDragControls();
  const self = useRef<HTMLLIElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [open, setOpen] = useState(false);
  // 編輯 closes an open row.
  if (selecting && open) setOpen(false);
  const [armed, setArmed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // The consumer's confirmation is open.
  const [asking, setAsking] = useState(false);
  const openWidth = ACTION_WIDTH * (actions.length + 1);
  const fullAt = () => Math.max(openWidth + 40, (self.current?.offsetWidth ?? 375) * 0.6);

  const to = (target: number) =>
    reduced ? x.jump(target) : void animate(x, target, { ...SPRING, velocity: x.getVelocity() });
  function close() {
    setOpen(false);
    to(0);
  }

  // Past the full-swipe point, 刪除 takes the whole width (with a tick where the device has one).
  useMotionValueEvent(x, "change", (value) => {
    const next = -value >= fullAt();
    if (next === armed) return;
    setArmed(next);
    if (next) navigator.vibrate?.(8);
  });

  useEffect(() => {
    if (selecting) x.jump(0);
  }, [selecting, x]);
  // Another row opening, or a tap anywhere else, closes this one (not while its confirmation,
  // which is elsewhere on the page, is open).
  const closeNow = useEffectEvent(close);
  useEffect(() => {
    if (!open || asking) return;
    const close = closeNow;
    const others = (event: Event) => {
      if ((event as CustomEvent).detail !== self.current) close();
    };
    const outside = (event: PointerEvent) => {
      if (!self.current?.contains(event.target as Node)) close();
    };
    window.addEventListener(OPEN_EVENT, others);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener(OPEN_EVENT, others);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open, asking]);

  /** Slides the row out, closes the gap, then deletes (the list removes the row). */
  async function leave() {
    const row = self.current;
    if (!row) return;
    setLeaving(true);
    if (!reduced) {
      await animate(x, -row.offsetWidth, { duration: 0.18, ease: [0.32, 0.72, 0, 1] });
      await animate(
        row,
        { height: [row.offsetHeight, 0] },
        { duration: 0.22, ease: [0.32, 0.72, 0, 1] },
      );
    }
    try {
      await onDelete();
    } catch {
      // The list reports its own failure; the row comes back below.
    }
    // A list that keeps the row (a failed delete) gets it back.
    window.setTimeout(() => {
      if (!row.isConnected) return;
      row.style.height = "";
      x.jump(0);
      setOpen(false);
      setLeaving(false);
    }, 400);
  }

  /**
   * 刪除 from a full swipe, the revealed button or the trash button. With `confirmDelete` it asks
   * first and the row stays: a full swipe snaps it closed, a revealed 刪除 stays revealed.
   */
  async function remove(from: "swipe" | "button" | "trash") {
    if (leaving || asking) return;
    if (!confirmDelete) return void leave();
    if (from === "swipe") close();
    setAsking(true);
    let deleted = false;
    try {
      deleted = await confirmDelete();
    } catch {
      deleted = false;
    }
    if (!mounted.current) return;
    setAsking(false);
    if (deleted) await leave();
    else close();
  }

  /**
   * A dialog returns focus to the 刪除 it opened from; once the row has closed that button is
   * hidden, so focus goes to the row instead.
   */
  function hiddenFocus() {
    if (open || asking) return;
    content.current
      ?.querySelector<HTMLElement>('a[href], button:not([disabled]), [tabindex="0"]')
      ?.focus();
  }

  function onDragEnd(_: PointerEvent, info: PanInfo) {
    const where = settle({
      offset: x.get(),
      velocity: info.velocity.x,
      open: openWidth,
      full: fullAt(),
    });
    if (where === "commit") return void remove("swipe");
    setOpen(where === "open");
    to(where === "open" ? -openWidth : 0);
    if (where === "open")
      window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: self.current }));
  }

  const label = `${primary.label}${name}`;
  const PrimaryIcon = primary.icon ?? Trash2;
  const destructive = (primary.tone ?? "destructive") === "destructive";
  // In 編輯 the check circle (16 px padding and 24 px) comes before the row's own padding.
  const separatorStart = inset + (selecting ? 40 : 0);
  return (
    // `clip`, not `hidden`: nothing can scroll the row sideways (a scrollIntoView, a focus).
    <li ref={self} className="group/swipe relative overflow-clip">
      <m.div
        drag={selecting || leaving || asking ? false : "x"}
        dragControls={drag}
        dragListener={false}
        dragDirectionLock
        dragMomentum={false}
        // Free to the left (a full swipe); a rubber band past closed.
        dragConstraints={{ left: -10_000, right: 0 }}
        dragElastic={{ left: 0, right: 0.12 }}
        onDragStart={() => {
          moved.current = true;
        }}
        onDragEnd={onDragEnd}
        style={{ x }}
        onPointerDown={(event) => {
          moved.current = false;
          // Touch only: a mouse selects text and clicks; its delete is the trash button.
          if (event.pointerType === "touch" && !selecting && !asking) drag.start(event);
        }}
        onClickCapture={(event) => {
          const intent = tapIntent({
            moved: moved.current,
            open,
            selecting,
            onAction: Boolean(
              event.target instanceof Node && actionsRef.current?.contains(event.target),
            ),
          });
          moved.current = false;
          if (intent === "pass") return;
          event.preventDefault();
          event.stopPropagation();
          if (intent === "close") close();
          else if (intent === "select") onSelectedChange?.(!selected);
        }}
        className={cn(
          "relative flex touch-pan-y items-stretch bg-card",
          // Opaque tints over the whole row: the red under it never shows through.
          "pointer-fine:hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] has-[.group:active]:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))] has-[.group:focus-visible]:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]",
          "[&_.group]:!bg-transparent [&_.group>span]:!border-t-0",
        )}
      >
        {/* The actions ride on the row's trailing edge, so they grow as it moves (transform
            only); the row's clip hides them while closed. */}
        <div
          ref={actionsRef}
          aria-hidden={!open}
          onFocus={hiddenFocus}
          className="absolute inset-y-0 left-full flex w-[200%]"
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              tabIndex={open ? 0 : -1}
              onClick={() => {
                close();
                action.onAction();
              }}
              className={cn(
                "flex shrink-0 items-center justify-center bg-muted-foreground text-[15px] font-medium text-white",
                action.className,
              )}
              style={{ width: ACTION_WIDTH }}
            >
              {action.label}
            </button>
          ))}
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={() => void remove("button")}
            className={cn(
              "flex flex-1 items-center text-[15px] font-medium transition-transform duration-200 ease-out motion-reduce:transition-none",
              destructive ? "bg-destructive text-white" : "bg-primary text-primary-foreground",
            )}
            // A full swipe: the primary action covers the other actions.
            style={{
              transform: armed ? `translateX(-${ACTION_WIDTH * actions.length}px)` : undefined,
            }}
          >
            <m.span
              className="block text-center"
              style={{ width: ACTION_WIDTH }}
              animate={armed && !reduced ? { scale: [1, 1.12, 1] } : { scale: 1 }}
              transition={{ duration: 0.22 }}
            >
              {primary.label}
            </m.span>
          </button>
        </div>
        {/* One hairline, from the text to the trailing edge (not on the first row). */}
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 right-0 hidden h-px bg-border/80 [li+li_&]:block"
          style={{ left: separatorStart }}
        />
        {selecting && (
          <span className="flex shrink-0 items-center pl-4">
            <label
              className={cn(
                "grid size-6 cursor-pointer place-items-center rounded-full border-2 transition-colors focus-inset-within [--focus-offset:-4px]",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/40",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={selected}
                aria-label={`選取${name}`}
                onChange={(event) => onSelectedChange?.(event.target.checked)}
              />
              {selected && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
            </label>
          </span>
        )}
        <div ref={content} className="min-w-0 flex-1">
          {children}
        </div>
        {!selecting && (
          // Touch screens keep it for screen readers and keyboards (shown when focused).
          <span className="flex shrink-0 items-center pr-2 pointer-coarse:not-focus-within:sr-only">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-delete
                  aria-label={label}
                  onClick={() => void remove("trash")}
                  className={cn(
                    "grid size-8 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within/swipe:opacity-100 group-hover/swipe:opacity-100 hover:bg-muted focus-inset focus-visible:opacity-100",
                    destructive ? "hover:text-destructive" : "hover:text-foreground",
                  )}
                >
                  <PrimaryIcon className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>{primary.label}</TooltipContent>
            </Tooltip>
          </span>
        )}
      </m.div>
    </li>
  );
}
