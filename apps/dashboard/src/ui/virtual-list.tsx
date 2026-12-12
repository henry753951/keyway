/**
 * A single-column list that renders only the rows near the viewport once it is long. Rows are
 * measured as they render, so they may differ in height; the row holding keyboard focus stays
 * rendered while the list scrolls.
 */
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Virtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type Ref,
} from "react";
import { SCROLL_ROOT_ID } from "./lib/scroll-root.js";
import { cn } from "./lib/utils.js";

/**
 * Lists shorter than this render every row: a few dozen rows cost less than measuring them,
 * and the plain markup keeps the entrance animations of short lists.
 */
export const VIRTUAL_FROM = 50;

export type VirtualListHandle = { sizes: () => VirtualItem[] };

const appScrollRoot = () => document.getElementById(SCROLL_ROOT_ID);

/** Where `element` starts inside the scroll container's content. */
function offsetWithin(element: HTMLElement, scroller: HTMLElement) {
  return (
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  );
}

type Props<T> = {
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T, index: number) => ReactNode;
  estimateSize: number;
  label: string;
  /** Space between rows; must match the list's CSS gap. */
  gap?: number;
  className?: string;
  itemClassName?: string;
  /** The scrolling element; defaults to the shell's content area. */
  getScrollElement?: () => HTMLElement | null;
  /** Row sizes measured on an earlier visit, so returning lands on the same rows. */
  initialSizes?: VirtualItem[];
  handle?: Ref<VirtualListHandle>;
  /** False while more pages may follow, so the row count is announced as unknown. */
  complete?: boolean;
};

export function VirtualList<T>(props: Props<T>) {
  const { items, getKey, renderItem, label, className, itemClassName, handle } = props;
  const plain = useRef<HTMLUListElement>(null);
  const plainSizes = useRef<VirtualItem[]>([]);
  const rows = useRef<VirtualListHandle>(null);
  const virtual = items.length >= VIRTUAL_FROM;

  // While plain, measure the rows so switching to the virtual list keeps every row in place.
  useLayoutEffect(() => {
    const list = plain.current;
    if (virtual || !list) return;
    plainSizes.current = (Array.from(list.children) as HTMLElement[]).map((row, index) => ({
      index,
      key: getKey(items[index]),
      start: 0,
      end: row.offsetHeight,
      size: row.offsetHeight,
      lane: 0,
    }));
  });
  useImperativeHandle(
    handle,
    () => ({ sizes: () => rows.current?.sizes() ?? plainSizes.current }),
    [],
  );

  if (virtual)
    return (
      <VirtualRows
        {...props}
        handle={rows}
        initialSizes={() => (props.initialSizes?.length ? props.initialSizes : plainSizes.current)}
      />
    );
  return (
    <ul ref={plain} aria-label={label} className={className}>
      {items.map((item, index) => (
        <li key={getKey(item)} className={itemClassName}>
          {renderItem(item, index)}
        </li>
      ))}
    </ul>
  );
}

function VirtualRows<T>({
  items,
  getKey,
  renderItem,
  estimateSize,
  label,
  gap = 0,
  className,
  itemClassName,
  getScrollElement = appScrollRoot,
  initialSizes,
  handle,
  complete = true,
}: Omit<Props<T>, "initialSizes"> & { initialSizes: () => VirtualItem[] }) {
  const list = useRef<HTMLUListElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [initial] = useState(initialSizes);
  const focusedRow = useRef<number | null>(null);
  // Not compiled by React Compiler; the instance re-renders this component itself.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer: Virtualizer<HTMLElement, HTMLLIElement> = useVirtualizer({
    count: items.length,
    getScrollElement,
    estimateSize: () => estimateSize,
    getItemKey: (index) => getKey(items[index]),
    gap,
    overscan: 6,
    scrollMargin,
    initialMeasurementsCache: initial,
    useFlushSync: false,
    rangeExtractor: (range) => {
      const rows = defaultRangeExtractor(range);
      const focused = focusedRow.current;
      if (focused === null || focused >= range.count || rows.includes(focused)) return rows;
      return [...rows, focused].sort((a, b) => a - b);
    },
  });
  useImperativeHandle(handle, () => ({ sizes: () => virtualizer.takeSnapshot() }), [virtualizer]);

  // Headers, notices and filters above the list can change height; keep the offset exact.
  useLayoutEffect(() => {
    const element = list.current;
    const scroller = getScrollElement();
    if (!element || !scroller) return;
    const update = () => setScrollMargin(Math.round(offsetWithin(element, scroller)));
    update();
    const observer = new ResizeObserver(update);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [getScrollElement]);

  const rowOf = (event: FocusEvent) => {
    const row = (event.target as Element).closest("[data-index]")?.getAttribute("data-index");
    return row === null || row === undefined ? null : Number(row);
  };

  return (
    <ul
      ref={list}
      aria-label={label}
      className={cn("relative", className)}
      style={{ height: virtualizer.getTotalSize() }}
      onFocusCapture={(event) => {
        focusedRow.current = rowOf(event);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) focusedRow.current = null;
      }}
    >
      {virtualizer.getVirtualItems().map((row) => (
        <li
          key={row.key}
          ref={virtualizer.measureElement}
          data-index={row.index}
          aria-posinset={row.index + 1}
          aria-setsize={complete ? items.length : -1}
          className={cn("absolute inset-x-0 top-0", itemClassName)}
          style={{ transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)` }}
        >
          {renderItem(items[row.index], row.index)}
        </li>
      ))}
    </ul>
  );
}
