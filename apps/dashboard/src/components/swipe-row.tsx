import { Check, Trash2 } from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** One revealed button's width. */
export const ACTION_WIDTH = 88;

/** A row opened by a swipe closes the one opened before it. */
const OPEN_EVENT = "keyway:swipe-open";

/** iOS's swipe springs: quick, no bounce on open, a little on the way back. */
const SPRING = { type: "spring", stiffness: 520, damping: 46, mass: 0.9 } as const;

/**
 * Where a swipe settles when the finger lifts (as iOS Mail decides):
 * - past `full` of the row (or flung hard past the buttons): 刪除 runs;
 * - past half the buttons, or flung left: the buttons stay open;
 * - else it closes (a fling right always closes).
 */
export function settle({
  offset,
  velocity,
  open,
  full,
}: {
  offset: number;
  velocity: number;
  open: number;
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
  onAction: boolean;
}): "swallow" | "pass" | "close" | "select" {
  if (moved) return "swallow";
  if (open) return onAction ? "pass" : "close";
  if (selecting) return "select";
  return "pass";
}

export type SwipeAction = {
  label: string;
  onAction: () => void;
  className?: string;
};

/**
 * A list row with swipe actions, the iOS way:
 * - on touch, the row follows the finger left to show 刪除 (and any other `actions`) under it;
 *   a full swipe deletes, a partial one stays open or closes by distance and speed; the row is
 *   opaque throughout, and the page still scrolls vertically (the axis locks on the first move);
 * - with a mouse or keyboard, a trash button after the row's value, shown on hover or focus,
 *   with the tooltip 「刪除」 (screen readers always have it);
 * - in 編輯 (`selecting`), a check circle on the leading edge and a tap selects the row.
 *
 * Deleting, two ways:
 * - undoable (no `confirmDelete`): the row slides out and closes the gap, then `onDelete` runs;
 * - confirm first (`confirmDelete` resolves true/false): a full swipe or the trash button asks
 *   while the row stays; only a yes slides the row out, then `onDelete` lets the list drop it.
 *   No keeps the row as it was (closed).
 */
export function SwipeRow({
  children,
  name,
  onDelete,
  confirmDelete,
  actions = [],
  selecting = false,
  selected = false,
  onSelectedChange,
  inset = 60,
}: {
  children: ReactNode;
  /** The row's name for the screen reader and the trash button ("刪除{name}"). */
  name: string;
  onDelete: () => void | Promise<void>;
  confirmDelete?: () => boolean | Promise<boolean>;
  actions?: SwipeAction[];
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Where the separator starts, from the row's left edge. */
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
    const others = (event: Event) => {
      if ((event as CustomEvent<HTMLElement | null>).detail !== self.current) closeNow();
    };
    const outside = (event: PointerEvent) => {
      if (!self.current?.contains(event.target as Node)) closeNow();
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

  /** 刪除 from a full swipe, the revealed button or the trash button. */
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

  function onDragEnd(_: unknown, info: PanInfo) {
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

  const label = `刪除${name}`;
  // In 編輯 the check circle comes before the row's own padding.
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
        )}
      >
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
            className="flex flex-1 items-center bg-destructive text-[15px] font-medium text-white transition-transform duration-200 ease-out motion-reduce:transition-none"
            // A full swipe: 刪除 covers the other actions.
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
              刪除
            </m.span>
          </button>
        </div>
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
                  className="grid size-8 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within/swipe:opacity-100 group-hover/swipe:opacity-100 hover:bg-muted hover:text-destructive focus-inset focus-visible:opacity-100"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>刪除</TooltipContent>
            </Tooltip>
          </span>
        )}
      </m.div>
    </li>
  );
}
