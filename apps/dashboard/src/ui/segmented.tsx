import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "./lib/utils.js";

export type SegmentedOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

/** iOS's segmented control spring: quick, a little give, no visible bounce. */
const spring = { type: "spring", stiffness: 520, damping: 42, mass: 0.9 } as const;

/**
 * A few choices in one track, a sliding pill under the chosen one (DESIGN.md §4.7, §9).
 *
 * - `kind`: `radio` picks a value (a setting, a period); `tabs` switches what the page shows
 *   below it, whose panels carry `segmentedPanelId(id, value)`.
 * - `size`: `md` 36 px, `sm` 28 px (beside a group's caption: 即時 | 24 小時). The tap area is
 *   at least 44 px tall either way.
 * - `stretch`: the track fills its line and the segments share it equally (a phone's scopes).
 *
 * The pill is one element that springs to the chosen segment: interruptible (a second choice
 * mid-way turns it from where it is), still under reduced motion. Arrow keys, Home and End move
 * the choice, as in a native radio group or tab list; the focused segment shows a ring.
 *
 * Needs Motion's features (`MotionFeatures`) above it, like every `m.*` component.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  kind = "radio",
  id,
  disabled,
  size = "md",
  stretch = false,
  className,
}: {
  /** The control's accessible name. */
  label: string;
  value: T | null;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  kind?: "radio" | "tabs";
  /** Tabs: the prefix linking each tab to its panel. */
  id?: string;
  disabled?: boolean;
  size?: "md" | "sm";
  stretch?: boolean;
  className?: string;
}) {
  const tabs = kind === "tabs";
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);

  // The pill follows the chosen segment's box (its label, the font, the track's width).
  const measure = useCallback(() => {
    const node = track.current;
    const chosen =
      value === null
        ? null
        : node?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!node || !chosen) return setPill(null);
    const next = { x: chosen.offsetLeft, width: chosen.offsetWidth };
    setPill((current) => (current?.x === next.x && current.width === next.width ? current : next));
  }, [value]);
  useLayoutEffect(() => {
    measure();
    const node = track.current;
    if (!node || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => observer.disconnect();
  }, [measure, options.length]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const enabled = options.filter((option) => !option.disabled && !disabled);
    if (!enabled.length) return;
    const index = enabled.findIndex((option) => option.value === value);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? enabled.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length;
    event.preventDefault();
    const target = enabled[next]!;
    onChange(target.value);
    track.current
      ?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(target.value)}"]`)
      ?.focus();
  }

  return (
    <div
      ref={track}
      role={tabs ? "tablist" : "radiogroup"}
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-size={size}
      className={cn(
        "relative isolate max-w-full shrink-0 rounded-full bg-muted p-0.5",
        stretch ? "flex w-full" : "inline-flex",
        disabled && "opacity-50",
        className,
      )}
    >
      {pill && (
        <m.span
          aria-hidden
          data-segmented-pill=""
          className="absolute inset-y-0.5 left-0 -z-10 rounded-full bg-card shadow-[0_1px_2px_rgb(25_28_24/0.08),0_2px_6px_-1px_rgb(25_28_24/0.1)]"
          initial={false}
          animate={{ x: pill.x, width: pill.width }}
          transition={reduced ? { duration: 0 } : spring}
        />
      )}
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            data-value={option.value}
            // A segmented pill; native radios and tabs cannot carry this layout.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role={tabs ? "tab" : "radio"}
            aria-checked={tabs ? undefined : on}
            aria-selected={tabs ? on : undefined}
            aria-controls={tabs && id ? segmentedPanelId(id, option.value) : undefined}
            id={tabs && id ? segmentedTabId(id, option.value) : undefined}
            tabIndex={on || (value === null && option === options[0]) ? 0 : -1}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={onKeyDown}
            className={cn(
              // The tap area reaches 44 px above and below the track, never wider than the
              // segment, so neighbours never overlap.
              "relative inline-grid place-items-center rounded-full whitespace-nowrap transition-colors duration-200 select-none",
              "before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-['']",
              "focus-inset",
              "disabled:cursor-default disabled:text-label-tertiary",
              size === "sm" ? "h-6 px-2.5 text-[12px]" : "h-8 px-3.5 text-[13px]",
              stretch && "flex-1",
              on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              // Before the pill is measured (the first frame): the chosen segment draws its own.
              on && !pill && "bg-card shadow-sm",
            )}
          >
            {/* The label at both weights in one cell: changing the choice never shifts the
                segments (the bold copy only holds the width). */}
            {/* A label may carry a mark before its text (a live dot): laid out in a row. */}
            <span
              className={cn(
                "col-start-1 row-start-1 inline-flex items-center gap-1.5",
                on && "font-medium",
              )}
            >
              {option.label}
            </span>
            <span
              aria-hidden
              className="invisible col-start-1 row-start-1 inline-flex h-0 items-center gap-1.5 font-medium"
            >
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export const segmentedPanelId = (id: string, value: string) => `${id}-panel-${value}`;
export const segmentedTabId = (id: string, value: string) => `${id}-tab-${value}`;
