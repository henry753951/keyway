import { ChevronRight } from "lucide-react";
import { cn } from "./lib/utils.js";
import { useRowFade } from "./lib/group-context.js";
import { row, sectionGap } from "./tokens.js";

/*
 * Placeholders shaped like what they stand for (DESIGN.md §6.1). They are built from the same
 * tokens as the rows, groups and headers they replace (`row.pad`, `row.body`, `row.iconTile`,
 * the type line heights), so a placeholder and its content line up and cannot drift apart. The
 * fill is quiet and still: no pulse, no sweep. `PageState` decides when they appear.
 */

/** One quiet block. Prefer the shaped placeholders below; this is their building piece. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden
      className={cn("rounded-md bg-placeholder", className)}
      {...props}
    />
  );
}

/** Widths that vary from row to row, so a list does not read as identical stripes. */
const labelWidths = ["w-[46%]", "w-[62%]", "w-[38%]", "w-[54%]", "w-[42%]", "w-[58%]"];
const detailWidths = ["w-[64%]", "w-[48%]", "w-[72%]", "w-[56%]", "w-[68%]", "w-[44%]"];
const valueWidths = ["w-14", "w-10", "w-16", "w-12"];

/** A bar the height of a text line of the given role, centred in that line's box. */
function Line({ kind, className }: { kind: "label" | "secondary" | "title"; className: string }) {
  const box = { label: "h-5", secondary: "h-[18px]", title: "h-[34px] lg:h-9" }[kind];
  const bar = { label: "h-3", secondary: "h-2.5", title: "h-5" }[kind];
  return (
    <span aria-hidden className={cn("flex items-center", box)}>
      <span className={cn("block rounded-full bg-placeholder", bar, className)} />
    </span>
  );
}

export type RowSkeletonShape = {
  /** The leading mark the real rows have: an icon tile, an avatar, or none. */
  leading?: "icon" | "avatar" | "none";
  /** The real rows have a second line. */
  detail?: boolean;
  /** The real rows have a value at their end. */
  value?: boolean;
  /** The real rows end with a switch. */
  toggle?: boolean;
  /** The real rows open a page. */
  chevron?: boolean;
};

/** The row variants as placeholders, named after the components they stand for. */
export type RowSkeletonVariant =
  /** NavigationRow with an icon: icon · title · subtitle · chevron. */
  | "navigation"
  /** ProfileRow: avatar · name · one line · chevron. */
  | "profile"
  /** ValueRow: label · value. */
  | "value"
  /** A row with a second line and no leading mark (a message, an announcement). */
  | "two-line"
  /** ToggleRow: label · switch. */
  | "toggle"
  /** One line. */
  | "plain";

export const rowSkeletonShapes: Record<RowSkeletonVariant, RowSkeletonShape> = {
  navigation: { leading: "icon", detail: true, chevron: true },
  profile: { leading: "avatar", detail: true, chevron: true },
  value: { value: true },
  "two-line": { detail: true, chevron: true },
  toggle: { toggle: true },
  plain: {},
};

/** One row's placeholder, in Row's own box (same padding, height and hairline). */
export function RowSkeleton({
  index = 0,
  leading = "none",
  detail = false,
  value = false,
  toggle = false,
  chevron = false,
}: RowSkeletonShape & { index?: number }) {
  const pick = (list: string[]) => list[index % list.length]!;
  const fade = useRowFade();
  return (
    <li aria-hidden className={cn("flex w-full items-center gap-3", row.pad, fade)}>
      {leading === "icon" && <span className={cn(row.iconTile, "bg-placeholder")} />}
      {leading === "avatar" && <span className="size-10 shrink-0 rounded-full bg-placeholder" />}
      <span className={row.body}>
        <span className="min-w-0 flex-1">
          <Line kind="label" className={pick(labelWidths)} />
          {detail && (
            <span className="mt-0.5 block">
              <Line kind="secondary" className={pick(detailWidths)} />
            </span>
          )}
        </span>
        {value && <Line kind="label" className={pick(valueWidths)} />}
        {toggle && <span className="h-[31px] w-[51px] shrink-0 rounded-full bg-placeholder" />}
        {chevron && (
          <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground/35" aria-hidden />
        )}
      </span>
    </li>
  );
}

/**
 * A group of rows as a placeholder: a Section's surface with `rows` rows of the variant the page
 * really uses (or an explicit `shape`). `caption` reserves the caption line; pass the real
 * caption text when it is known without data.
 */
export function ListSkeleton({
  rows = 3,
  variant = "navigation",
  shape,
  caption,
  groups = 1,
  className,
}: {
  /** Rows per group; use the last known count (`useRememberedCount`) when there is one. */
  rows?: number;
  variant?: RowSkeletonVariant;
  /** Instead of `variant`, for a row the variants do not cover. */
  shape?: RowSkeletonShape;
  /** `true` reserves a caption line; a string shows the real caption. */
  caption?: boolean | string;
  /** Several groups of `rows` each (a list split by category). */
  groups?: number;
  className?: string;
}) {
  const rowShape = shape ?? rowSkeletonShapes[variant];
  const count = clampRows(rows);
  return (
    <div aria-hidden className={cn(sectionGap, className)}>
      {Array.from({ length: Math.max(1, groups) }, (_, group) => (
        <div key={group} className={sectionGap}>
          {caption && (
            <div className="mb-1.5 flex min-h-7 items-end px-4">
              {typeof caption === "string" ? (
                <span className="text-[13px] leading-[1.4] font-medium text-muted-foreground">
                  {caption}
                </span>
              ) : (
                <Line kind="secondary" className={group % 2 ? "w-14" : "w-20"} />
              )}
            </div>
          )}
          <ul className="overflow-hidden bg-card group-surface">
            {Array.from({ length: count }, (_, index) => (
              <RowSkeleton key={index} index={index + group} {...rowShape} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * A stat or usage card as a placeholder: a caption, a large number and one line, optionally a
 * meter. `count` lays several side by side as the real cards do.
 */
export function StatSkeleton({
  count = 1,
  meter = false,
  className,
}: {
  count?: number;
  meter?: boolean;
  /** The real grid's columns (`sm:grid-cols-2 lg:grid-cols-3`). */
  className?: string;
}) {
  return (
    <div aria-hidden className={cn("grid gap-3", sectionGap, className)}>
      {Array.from({ length: Math.max(1, count) }, (_, index) => (
        <div key={index} className="grid gap-2 bg-card p-4 group-surface">
          <Line kind="secondary" className={index % 2 ? "w-16" : "w-20"} />
          <span className="flex h-[34px] items-center">
            <span className="block h-6 w-24 rounded-md bg-placeholder" />
          </span>
          {meter && <span className="block h-1.5 w-full rounded-full bg-placeholder" />}
          <Line kind="secondary" className={index % 2 ? "w-[52%]" : "w-[64%]"} />
        </div>
      ))}
    </div>
  );
}

/**
 * The head of a detail page (a person, a machine, an app) as a placeholder: the avatar or icon,
 * the name and one line. Use it when the name itself comes with the data; when the title is
 * known (from the row that was tapped), render the real header instead.
 */
export function DetailHeaderSkeleton({
  leading = "avatar",
  className,
}: {
  leading?: "avatar" | "icon" | "none";
  className?: string;
}) {
  return (
    <div aria-hidden className={cn("flex items-center gap-4 px-1 pb-2", sectionGap, className)}>
      {leading === "avatar" && <span className="size-16 shrink-0 rounded-full bg-placeholder" />}
      {leading === "icon" && <span className="size-14 shrink-0 rounded-[14px] bg-placeholder" />}
      <span className="min-w-0 flex-1">
        <Line kind="title" className="w-[44%]" />
        <span className="mt-1 block">
          <Line kind="secondary" className="w-[30%]" />
        </span>
      </span>
    </div>
  );
}

/** A placeholder never lists more rows than fit a phone's screen, nor fewer than one. */
export const MAX_SKELETON_ROWS = 8;
export function clampRows(rows: number) {
  return Math.min(MAX_SKELETON_ROWS, Math.max(1, Math.round(rows) || 1));
}

export { Skeleton };
