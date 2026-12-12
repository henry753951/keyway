import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/ui/lib/utils";
import { percent, slotTone, slotWindow, windowText, type Tone } from "./model";

/**
 * The status page's charts: plain inline SVG, no chart library. Every chart can be scrubbed
 * with a pointer, a finger or the arrow keys, and says what it shows in words for screen
 * readers. Nothing here animates, so reduced motion needs no special case.
 */

export const toneFill: Record<Tone, string> = {
  good: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  none: "bg-muted",
};
export const toneDot: Record<Tone, string> = {
  good: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  none: "bg-muted-foreground/40",
};
export function StateDot({ tone, className }: { tone: Tone; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", toneDot[tone], className)}
    />
  );
}

/** Which slot the reader points at; shared when two charts show the same slots. */
export type Scrub = ReturnType<typeof useScrub>;

export function useScrub(count: number) {
  const [index, setIndex] = useState<number | null>(null);
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  const pick = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0)
      setIndex(clamp(Math.floor(((event.clientX - box.left) / box.width) * count)));
  };
  return {
    index: index === null || count === 0 ? null : clamp(index),
    count,
    /** Spread on the element that spans the slots. */
    surface: {
      tabIndex: 0,
      onPointerMove: pick,
      onPointerDown: pick,
      // A finger lifted keeps its reading; a mouse that leaves clears it.
      onPointerLeave: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType === "mouse") setIndex(null);
      },
      onBlur: () => setIndex(null),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const moves: Record<string, (current: number) => number> = {
          ArrowLeft: (current) => current - 1,
          ArrowRight: (current) => current + 1,
          Home: () => 0,
          End: () => count - 1,
        };
        const move = moves[event.key];
        if (!move || count === 0) return;
        event.preventDefault();
        setIndex((current) => clamp(move(current ?? count - 1)));
      },
    },
  };
}

/**
 * A scrubbable chart is a slider over its slots: arrow keys move, and the value text is
 * the slot's time and readings. With nothing chosen it reads the newest slot.
 */
function sliderProps(scrub: Scrub, label: string, valueText: (index: number) => string) {
  const index = scrub.index ?? Math.max(0, scrub.count - 1);
  return {
    role: "slider" as const,
    "aria-label": label,
    "aria-valuemin": 0,
    "aria-valuemax": Math.max(0, scrub.count - 1),
    "aria-valuenow": index,
    "aria-valuetext": scrub.count ? valueText(index) : "沒有資料",
  };
}

const scrubSurface = "relative touch-pan-y outline-none select-none focus-inset rounded-[3px]";

/**
 * Availability slots, oldest on the left. In a list row it is decoration (the row says the
 * uptime in words); with `scrub` each slot can be read, and the active one is marked.
 */
export function HistoryStrip({
  history,
  end,
  stepSeconds,
  scrub,
  label,
  className,
}: {
  history: readonly (number | null)[];
  end: string;
  stepSeconds: number;
  scrub?: Scrub;
  /** The accessible name when interactive, e.g. "30 天可用率". */
  label?: string;
  className?: string;
}) {
  const active = scrub?.index ?? null;
  return (
    <div
      className={cn("flex items-stretch", scrub && scrubSurface, className)}
      style={{ columnGap: `min(2px, ${32 / Math.max(history.length, 1)}%)` }}
      {...(scrub
        ? {
            ...scrub.surface,
            ...sliderProps(scrub, label ?? "可用率", (index) => {
              const slot = slotWindow(Date.parse(end), stepSeconds, history.length, index);
              const value = history[index] ?? null;
              return `${windowText(slot.start, slot.end)}：${value === null ? "沒有資料" : percent(value)}`;
            }),
          }
        : { "aria-hidden": true })}
    >
      {history.map((value, index) => (
        <span
          key={index}
          className={cn(
            "min-w-0 flex-1 rounded-[2px] transition-opacity duration-100 motion-reduce:transition-none",
            toneFill[slotTone(value)],
            active !== null && active !== index && "opacity-45",
          )}
        />
      ))}
    </div>
  );
}

export type LineSeries = {
  label: string;
  values: readonly (number | null)[];
  /** What is drawn, when it differs from the readout (gaps the line joins); `values` otherwise. */
  path?: readonly (number | null)[];
  /** Ink by default; green and blue for two series that read apart (網路's 接收 and 傳送). */
  tone: "ink" | "blue" | "green";
};
const strokeClass = {
  ink: "text-foreground/80",
  blue: "text-chart-2",
  green: "text-success",
} as const;
export const seriesKey = {
  ink: "bg-foreground/80",
  blue: "bg-chart-2",
  green: "bg-success",
} as const;
const keyClass = seriesKey;

/**
 * Where a value sits: 0 at `floor` above the bottom (so a line at 0 % stays clear of the
 * baseline), the ceiling at the top.
 */
const plotY = (value: number, height: number, ceiling: number, floor: number) =>
  height - floor - (Math.max(0, Math.min(value, ceiling)) / ceiling) * (height - floor);

/** An SVG path through the slot centres; nulls lift the pen, lone points draw a dot. */
export function linePath(
  values: readonly (number | null)[],
  width: number,
  height: number,
  ceiling: number,
  floor = 0,
): string {
  const x = (index: number) => ((index + 0.5) / values.length) * width;
  const y = (value: number) => plotY(value, height, ceiling, floor);
  let path = "";
  values.forEach((value, index) => {
    if (value === null) return;
    const joined = index > 0 && values[index - 1] != null;
    const lone = !joined && values[index + 1] == null;
    path += `${joined ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    if (lone) path += `h0.1`;
  });
  return path;
}

/** The area under `linePath`: one closed shape per unbroken run of two or more points. */
export function areaPath(
  values: readonly (number | null)[],
  width: number,
  height: number,
  ceiling: number,
  floor = 0,
): string {
  const x = (index: number) => ((index + 0.5) / values.length) * width;
  const y = (value: number) => plotY(value, height, ceiling, floor);
  let path = "";
  let start = -1;
  values.forEach((value, index) => {
    if (value === null) return;
    if (index === 0 || values[index - 1] == null) start = index;
    path += `${start === index ? "M" : "L"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    if (values[index + 1] == null)
      path +=
        index === start
          ? ""
          : `L${x(index).toFixed(1)},${height}L${x(start).toFixed(1)},${height}Z`;
  });
  // A lone point has no area: drop its stray move.
  return path.replace(/M[\d.]+,[\d.]+(?=M|$)/g, "");
}

const WIDTH = 600;
/** Pixels between the baseline and a line at 0, so a quiet machine still shows its line. */
const FLOOR = 2;

/**
 * A line chart over evenly spaced slots ending at `end`: a crosshair and readout follow
 * the pointer (or the arrow keys); without one the readout shows the newest values.
 */
export function LineChart({
  series,
  ceiling,
  format,
  end,
  stepSeconds,
  startLabel,
  summary,
  scrub: shared,
  height = 140,
  readout = "values",
  axis = "always",
  className,
}: {
  series: readonly LineSeries[];
  ceiling: number;
  format: (value: number | null) => string;
  end: string;
  stepSeconds: number;
  startLabel: string;
  /** What the chart says, in a sentence, for screen readers. */
  summary: string;
  scrub?: Scrub;
  height?: number;
  /** "values": time and readings above the plot; "legend": series keys only; "none". */
  readout?: "values" | "legend" | "none";
  /** The time axis under the plot; "wide" hides it on phones, where charts stack and the
   * group's last chart carries it. */
  axis?: "always" | "wide" | "none";
  className?: string;
}) {
  const count = series[0]?.values.length ?? 0;
  // An id usable in url(#…): useId's colons would need escaping.
  const fillId = `fill${useId().replace(/[^\w-]/g, "")}`;
  const own = useScrub(count);
  const scrub = shared ?? own;
  const active = scrub.index;
  const window = active === null ? null : slotWindow(Date.parse(end), stepSeconds, count, active);
  const shown = (values: readonly (number | null)[]) =>
    active === null ? lastValue(values) : (values[active] ?? null);
  return (
    <figure className={cn("m-0", className)}>
      {readout !== "none" && (
        <p className="mb-3.5 flex min-h-5 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground tabular-nums">
          {readout === "values" && (
            <span>{window ? windowText(window.start, window.end) : "最新"}</span>
          )}
          {series.map((line) => (
            <span key={line.label} className="inline-flex items-baseline gap-1.5">
              {series.length > 1 && (
                <span
                  aria-hidden
                  className={cn("h-0.5 w-3 -translate-y-[3px] rounded-full", keyClass[line.tone])}
                />
              )}
              {(series.length > 1 || readout === "legend") && <span>{line.label}</span>}
              {readout === "values" && (
                <span className="font-medium text-foreground">{format(shown(line.values))}</span>
              )}
            </span>
          ))}
        </p>
      )}
      <div
        {...scrub.surface}
        {...sliderProps(scrub, summary, (index) => {
          const slot = slotWindow(Date.parse(end), stepSeconds, count, index);
          return `${windowText(slot.start, slot.end)}：${series
            .map((line) => `${line.label} ${format(line.values[index] ?? null)}`)
            .join("，")}`;
        })}
        className={scrubSurface}
        style={{ height }}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${height}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden
        >
          <defs>
            {series.map((line, index) => (
              <linearGradient
                key={line.label}
                id={`${fillId}-${index}`}
                x1="0"
                x2="0"
                y1="0"
                y2="1"
                className={strokeClass[line.tone]}
              >
                <stop offset="0" stopColor="currentColor" stopOpacity={index === 0 ? 0.14 : 0.1} />
                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {/* One faint gridline at the ceiling and the baseline; the label names the ceiling. */}
          <line
            x1={0}
            x2={WIDTH}
            y1={0}
            y2={0}
            className="stroke-border/70"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={0}
            x2={WIDTH}
            y1={height}
            y2={height}
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
          {series.map((line, index) => (
            <path
              key={`${line.label}-area`}
              d={areaPath(line.path ?? line.values, WIDTH, height, ceiling, FLOOR)}
              fill={`url(#${fillId}-${index})`}
              stroke="none"
            />
          ))}
          {series.map((line) => (
            <path
              key={line.label}
              d={linePath(line.path ?? line.values, WIDTH, height, ceiling, FLOOR)}
              className={strokeClass[line.tone]}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {active !== null && (
          <>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-px bg-foreground/25"
              style={{ left: `${((active + 0.5) / count) * 100}%` }}
            />
            {series.map((line) => {
              const value = (line.path ?? line.values)[active];
              if (value == null) return null;
              return (
                <span
                  key={line.label}
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute size-2 -translate-1/2 rounded-full ring-2 ring-background",
                    keyClass[line.tone],
                  )}
                  style={{
                    left: `${((active + 0.5) / count) * 100}%`,
                    top: `${(plotY(value, height, ceiling, FLOOR) / height) * 100}%`,
                  }}
                />
              );
            })}
          </>
        )}
        <span className="pointer-events-none absolute right-0 bottom-full mb-0.5 text-[10px] leading-none text-muted-foreground/70 tabular-nums">
          {format(ceiling)}
        </span>
      </div>
      <figcaption
        className={cn(
          "mt-1.5 flex justify-between text-[11px] text-muted-foreground",
          axis === "none" && "sr-only",
          axis === "wide" && "max-sm:sr-only",
        )}
      >
        <span>{startLabel}</span>
        <span>現在</span>
      </figcaption>
    </figure>
  );
}

function lastValue(values: readonly (number | null)[]): number | null {
  for (let index = values.length - 1; index >= 0; index--)
    if (values[index] !== null) return values[index]!;
  return null;
}

/** A small decorative trend line; the text next to it carries the value. */
export function Sparkline({
  values,
  ceiling,
  className,
}: {
  values: readonly (number | null)[];
  /** Defaults to the highest value, so the shape fills the height. */
  ceiling?: number;
  className?: string;
}) {
  const highest = Math.max(0, ...values.filter((value): value is number => value !== null));
  const top = ceiling ?? (highest || 1);
  const path = linePath(values, 100, 24, top * 1.08, 1.5);
  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      aria-hidden
      className={cn("h-6 overflow-visible text-foreground/70", className)}
    >
      {path && (
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
