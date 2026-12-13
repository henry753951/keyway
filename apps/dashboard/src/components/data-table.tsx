// The grid needs divs (its rows are CSS grid rows inside one surface); ARIA roles give them
// table semantics instead.
// oxlint-disable jsx-a11y/prefer-tag-over-role
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import {
  createContext,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import type { VirtualListHandle } from "@/components/virtual-list";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";

/*
 * A table that is one grid at wide sizes and a list of rows below 672 px (the container query
 * is the table's own width, not the window's). Header and rows share one grid template, so the
 * columns line up without a <table>. Rows that belong together (a day) are a group: a label on
 * the grid when wide, an inset group's caption when narrow.
 *
 *   <DataTable label="稽核紀錄" columns={[{ key: "when", label: "時間", width: "9rem" }, …]}>
 *     <DataTableGroup label="今天">
 *       <DataTableRow index={0} cells={{ when: "09:12", what: "登入" }}
 *         compact={{ title: "登入", trailing: "09:12" }} />
 *     </DataTableGroup>
 *   </DataTable>
 *
 * `compact` is how a narrow table reads a row; without it the grid shows at every width.
 * A long list flattens its groups into one `DataTableVirtualRows` (headings and rows as items).
 */

export type DataTableColumn = {
  key: string;
  label: string;
  /** A CSS grid track size (`1fr`, `9rem`, `minmax(0,2fr)`). */
  width: string;
  align?: "start" | "end";
  /** Let long text wrap in the cell instead of truncating it. */
  wrap?: boolean;
  muted?: boolean;
};

type TableContextValue = { columns: DataTableColumn[]; template: string };
const TableContext = createContext<TableContextValue | null>(null);

function useTable() {
  const table = useContext(TableContext);
  if (!table) throw new Error("DataTableRow and DataTableGroup belong inside a DataTable");
  return table;
}

const gridRow = "grid gap-x-4 px-4";
/** The hairline between rows, from the text's leading edge, never above the first row. */
const hairline =
  "relative [&+&]:before:absolute [&+&]:before:top-0 [&+&]:before:right-0 [&+&]:before:left-4 [&+&]:before:h-px [&+&]:before:bg-border/80";
/** The same hairline for a virtualised row, which cannot see its previous sibling. */
const ruleAbove =
  "relative before:absolute before:top-0 before:right-0 before:left-4 before:h-px before:bg-border/80";

export function DataTable({
  label,
  columns,
  stickyTop,
  busy,
  children,
  className,
}: {
  label: string;
  columns: DataTableColumn[];
  /** Pins the column header under the bars above it (a CSS length, e.g. `var(--sticky-top)`). */
  stickyTop?: string;
  busy?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const template = columns.map((column) => column.width).join(" ");
  return (
    <TableContext.Provider value={{ columns, template }}>
      <div className="@container">
        <div
          role="table"
          aria-label={label}
          aria-colcount={columns.length}
          aria-busy={busy || undefined}
          className={cn("@2xl:overflow-clip @2xl:group-surface @2xl:bg-card", className)}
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
                "min-h-10 items-center bg-card text-[12px] text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]",
              )}
              style={{ gridTemplateColumns: template }}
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

/** Rows that belong together. Wide: a label row on the grid. Phone: an inset group's caption. */
export function DataTableGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div role="rowgroup" className="@max-2xl:mb-6 @max-2xl:last:mb-0">
      {label && <DataTableHeading label={label} />}
      <div role="none" className="@max-2xl:overflow-clip @max-2xl:group-surface @max-2xl:bg-card">
        {children}
      </div>
    </div>
  );
}

/** A group's label as its own row (the day label in a flat, virtualised list). */
export function DataTableHeading({ label }: { label: string }) {
  const { columns } = useTable();
  return (
    <div
      role="row"
      className="flex px-4 pb-1.5 @max-2xl:min-h-7 @max-2xl:items-end @2xl:pt-4 @2xl:pb-1"
    >
      <span
        role="rowheader"
        aria-colspan={columns.length}
        className="min-w-0 truncate text-[12px] text-muted-foreground"
      >
        {label}
      </span>
    </div>
  );
}

/** One record. `cells` by column key; a missing or empty cell stays blank. */
export function DataTableRow({
  cells,
  compact,
  align = "center",
  ref,
  index,
  className,
}: {
  cells: Record<string, ReactNode>;
  compact?: {
    title: ReactNode;
    subtitle?: ReactNode;
    trailing?: ReactNode;
    trailingDetail?: ReactNode;
  };
  align?: "start" | "center";
  ref?: Ref<HTMLDivElement>;
  index?: number;
  className?: string;
}) {
  const { columns, template } = useTable();
  return (
    // The wrapper only draws the hairline; its rows (the grid, and the narrow form, one of which
    // is hidden at any width) belong to the group.
    <div ref={ref} role="none" data-index={index} className={cn(hairline, className)}>
      <div
        role="row"
        className={cn(
          gridRow,
          "min-h-12 py-2.5 text-[15px] pointer-fine:min-h-11 pointer-fine:py-2",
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
            className="flex min-h-12 items-start gap-3 px-4 py-2.5"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px]">{compact.title}</span>
              {compact.subtitle && (
                <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                  {compact.subtitle}
                </span>
              )}
            </span>
            {(compact.trailing || compact.trailingDetail) && (
              <span className="shrink-0 text-right whitespace-nowrap">
                {compact.trailing && (
                  <span className="block text-[15px] text-muted-foreground tabular-nums">
                    {compact.trailing}
                  </span>
                )}
                {compact.trailingDetail && (
                  <span className="mt-0.5 block text-[13px] text-muted-foreground tabular-nums">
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

const appScrollRoot = () => document.getElementById(SCROLL_ROOT_ID);

/**
 * A flat list of the table's items (day headings and rows), virtualised once it is long: only the
 * items near the viewport are drawn, between two spacers that keep the height. Items are measured
 * as they render, and their sizes are handed back through `handle` so returning lands on the same
 * rows (useScrollMemory). Each item is a `DataTableHeading` or a `DataTableRow`; `ruled` puts the
 * hairline above an item (a row that follows another row).
 */
export function DataTableVirtualRows<T>({
  items,
  getKey,
  estimateSize,
  ruled,
  renderItem,
  handle,
  initialSizes,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  /** Height before the item is measured. */
  estimateSize: (item: T) => number;
  ruled?: (item: T, index: number) => boolean;
  renderItem: (item: T) => ReactNode;
  handle?: Ref<VirtualListHandle>;
  initialSizes?: VirtualItem[];
}) {
  const body = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [initial] = useState(() => initialSizes ?? []);
  // Not compiled by React Compiler; the instance re-renders this component itself.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: items.length,
    getScrollElement: appScrollRoot,
    estimateSize: (index) => estimateSize(items[index]!),
    getItemKey: (index) => getKey(items[index]!),
    overscan: 8,
    scrollMargin,
    initialMeasurementsCache: initial,
    useFlushSync: false,
  });
  useImperativeHandle(handle, () => ({ sizes: () => virtualizer.takeSnapshot() }), [virtualizer]);

  // The table's offset inside the scroll container can change (filters above it, a notice).
  useLayoutEffect(() => {
    const element = body.current;
    const scroller = appScrollRoot();
    if (!element || !scroller) return;
    const update = () =>
      setScrollMargin(
        Math.round(
          element.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top +
            scroller.scrollTop,
        ),
      );
    update();
    const observer = new ResizeObserver(update);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  const visible = virtualizer.getVirtualItems();
  const first = visible[0];
  const last = visible.at(-1);
  const before = first ? first.start - scrollMargin : 0;
  const after = last ? virtualizer.getTotalSize() - (last.end - scrollMargin) : 0;

  return (
    <div
      ref={body}
      role="rowgroup"
      className="@max-2xl:overflow-clip @max-2xl:group-surface @max-2xl:bg-card"
    >
      {before > 0 && <div aria-hidden style={{ height: before }} />}
      {visible.map((row) => {
        const item = items[row.index]!;
        return (
          <div
            key={row.key}
            ref={virtualizer.measureElement}
            role="none"
            data-index={row.index}
            className={ruled?.(item, row.index) ? ruleAbove : undefined}
          >
            {renderItem(item)}
          </div>
        );
      })}
      {after > 0 && <div aria-hidden style={{ height: after }} />}
    </div>
  );
}
