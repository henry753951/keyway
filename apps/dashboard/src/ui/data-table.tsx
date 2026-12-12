// The grid needs divs (its rows are CSS grid rows inside one surface); ARIA roles give them
// table semantics instead.
// oxlint-disable jsx-a11y/prefer-tag-over-role

import { createContext, useContext, type CSSProperties, type ReactNode, type Ref } from "react";
import { cn } from "./lib/utils.js";
import { row, sectionGap, type } from "./tokens.js";

/*
 * A table of records on a wide page (a machine's 活動, 稽核紀錄), DESIGN.md §3–§4:
 *
 *   <DataTable label="連線紀錄" columns={columns} stickyTop="calc(var(--sticky-top) + 52px)">
 *     <DataTableGroup label="12月6日 週日">
 *       <DataTableRow cells={{ time, who, … }} compact={{ title, subtitle, trailing }} />
 *     </DataTableGroup>
 *   </DataTable>
 *
 * Where the table itself is 672 px wide or more (a container query, `@2xl`), it is one inset
 * surface: the column header is its first row (sticky under the page's bars), and every row and
 * day label sits inside the same surface on the same grid, so the columns line up by
 * construction. Narrower (a phone, a tablet's split view) there is no table: each group is an
 * inset group with its label as the caption, and each record is a list row (title, subtitle,
 * trailing value), the way a phone reads a log.
 *
 * Cells are plain content: an empty cell stays empty (no lone 「—」). Numeric columns
 * (`align: "end"`) are right-aligned with tabular figures.
 */

export type DataColumn = {
  key: string;
  label: string;
  /** A CSS grid track: `"4.5rem"`, `"minmax(8rem,1.4fr)"`. */
  width: string;
  /** Right-aligned, tabular figures: numbers, sizes, durations. */
  align?: "end";
  /** Secondary text colour (times, devices): L4 next to the row's main cells. */
  muted?: boolean;
  /** Let the cell run to more lines; otherwise it stays on one and truncates (user content). */
  wrap?: boolean;
};

type Table = { columns: DataColumn[]; template: string };

const TableContext = createContext<Table | null>(null);

function useTable(): Table {
  const table = useContext(TableContext);
  if (!table) throw new Error("DataTableRow and DataTableGroup belong inside a DataTable");
  return table;
}

const gridRow = "grid gap-x-4 px-4";

/** The hairline between rows, from the text's leading edge (iOS), never the first row's. */
const hairline =
  "relative [&+&]:before:absolute [&+&]:before:top-0 [&+&]:before:right-0 [&+&]:before:left-4 [&+&]:before:h-px [&+&]:before:bg-border/80";

export function DataTable({
  label,
  columns,
  stickyTop,
  busy,
  children,
  className,
}: {
  /** The table's accessible name. */
  label: string;
  columns: DataColumn[];
  /**
   * Where the column header sticks while the rows scroll under it: a CSS length below the
   * page's own sticky bars (`calc(var(--sticky-top) + 52px)`). Omitted: it scrolls away.
   */
  stickyTop?: string;
  /** A background read is under way (`aria-busy`). */
  busy?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const template = columns.map((column) => column.width).join(" ");
  const style = { gridTemplateColumns: template, top: stickyTop } as CSSProperties;
  return (
    <TableContext.Provider value={{ columns, template }}>
      {/* The table's own width decides, not the window's: beside a split view's list a tablet
          has less room than its width suggests. */}
      <div className="@container">
        <div
          role="table"
          aria-label={label}
          aria-colcount={columns.length}
          aria-busy={busy || undefined}
          className={cn(
            sectionGap,
            "@2xl:overflow-clip @2xl:bg-card @2xl:group-surface",
            className,
          )}
        >
          <div
            role="rowgroup"
            className={cn("z-10 hidden @2xl:block", stickyTop && "sticky")}
            style={{ top: stickyTop }}
          >
            <div
              role="row"
              className={cn(
                gridRow,
                "min-h-10 items-center bg-card shadow-[inset_0_-1px_0_var(--border)]",
                type.caption,
              )}
              style={style}
            >
              {columns.map((column) => (
                <span
                  key={column.key}
                  role="columnheader"
                  className={cn("truncate", column.align === "end" && "text-right")}
                >
                  {column.label}
                </span>
              ))}
            </div>
          </div>
          {children}
        </div>
      </div>
    </TableContext.Provider>
  );
}

/**
 * Rows that belong together (one day). Wide: a label row on the table's grid, inside the
 * surface. Phone: an inset group with the label as its caption.
 */
export function DataTableGroup({
  label,
  children,
}: {
  /** Omit for a table without groups. */
  label?: ReactNode;
  children: ReactNode;
}) {
  const { columns } = useTable();
  return (
    <div role="rowgroup" className={cn("@max-2xl:mb-6 @max-2xl:last:mb-0")}>
      {label && (
        <div
          role="row"
          className="flex px-4 pb-1.5 @max-2xl:min-h-7 @max-2xl:items-end @2xl:pt-4 @2xl:pb-1"
        >
          <span
            role="rowheader"
            aria-colspan={columns.length}
            className={cn("min-w-0 truncate", type.caption)}
          >
            {label}
          </span>
        </div>
      )}
      {/* Layout only: the rows inside belong to this rowgroup. */}
      <div role="none" className="@max-2xl:overflow-clip @max-2xl:bg-card @max-2xl:group-surface">
        {children}
      </div>
    </div>
  );
}

export type CompactRow = {
  /** The row's main text: 「張宏宇 · SSH」. */
  title: ReactNode;
  /** A second line of the facts that are known: 「2 小時 · MacBook Air」. */
  subtitle?: ReactNode;
  /** At the end of the first line: a time. */
  trailing?: ReactNode;
  /** Under `trailing`: a number (traffic). */
  trailingDetail?: ReactNode;
};

/**
 * One record. `cells` by column key; a missing or empty cell stays blank. `compact` is how a
 * phone reads it; without it the grid shows at every width (the caller keeps phones apart).
 */
export function DataTableRow({
  cells,
  compact,
  align = "center",
  ref,
  index,
  className,
}: {
  cells: Record<string, ReactNode>;
  compact?: CompactRow;
  /** `start` for rows whose cells may run to two lines. */
  align?: "center" | "start";
  /** For a virtualizer that measures rows. */
  ref?: Ref<HTMLDivElement>;
  /** `data-index`, for a virtualizer. */
  index?: number;
  className?: string;
}) {
  const { columns, template } = useTable();
  return (
    // The wrapper only draws the hairline; its rows (grid, and the phone's compact form, one of
    // which is display:none at any width) belong to the group.
    <div ref={ref} role="none" data-index={index} className={cn(hairline, className)}>
      <div
        role="row"
        className={cn(
          gridRow,
          "min-h-12 py-2.5 pointer-fine:min-h-11 pointer-fine:py-2",
          type.rowLabel,
          align === "start" ? "items-start" : "items-center",
          compact && "hidden @2xl:grid",
        )}
        style={{ gridTemplateColumns: template }}
      >
        {columns.map((column) => (
          <span
            key={column.key}
            role="cell"
            className={cn(
              "min-w-0",
              column.wrap ? "break-words" : "truncate",
              column.align === "end" && "text-right tabular-nums",
              column.muted && "text-muted-foreground",
            )}
          >
            {cells[column.key]}
          </span>
        ))}
      </div>
      {compact && (
        <div role="row" className="@2xl:hidden">
          <div
            role="cell"
            aria-colspan={columns.length}
            className={cn("flex items-start gap-3", row.pad, "min-h-12 py-2.5")}
          >
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", type.rowLabel)}>{compact.title}</span>
              {compact.subtitle && (
                <span className={cn("mt-0.5 block truncate", type.secondary)}>
                  {compact.subtitle}
                </span>
              )}
            </span>
            {(compact.trailing || compact.trailingDetail) && (
              <span className="shrink-0 text-right">
                {compact.trailing && (
                  <span className={cn("block text-muted-foreground tabular-nums", type.rowLabel)}>
                    {compact.trailing}
                  </span>
                )}
                {compact.trailingDetail && (
                  <span className={cn("mt-0.5 block tabular-nums", type.secondary)}>
                    {compact.trailingDetail}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
