import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/*
 * Shaped placeholders: each one has the size and shape of the content it stands in for, so the
 * page does not jump when the content arrives. Placeholders are decorative; the caller's
 * PageState provides the one screen-reader name.
 */

/** One row of a list: a leading tile, a title line and a short line below. */
export function RowSkeleton({ leading = "tile" }: { leading?: "tile" | "avatar" }) {
  return (
    <li className="flex min-h-16 items-center gap-3.5 px-4 py-3" aria-hidden>
      <Skeleton
        className={cn("size-10 shrink-0", leading === "avatar" ? "rounded-full" : "rounded-2xl")}
      />
      <span className="grid min-w-0 flex-1 gap-2">
        <Skeleton className="h-3.5 w-2/5 rounded-full" />
        <Skeleton className="h-3 w-3/5 rounded-full" />
      </span>
    </li>
  );
}

/** A plain list of rows on one surface (outside a group). */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden className="overflow-hidden rounded-2xl bg-card">
      <ul className="divide-y divide-border">
        {Array.from({ length: rows }, (_, index) => (
          <RowSkeleton key={index} />
        ))}
      </ul>
    </div>
  );
}

/**
 * A placeholder shaped like a DataTable: a column header and rows on one surface, the grid at
 * wide sizes and compact rows below 672 px (the same breakpoint as the table itself).
 */
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  const grid =
    "@2xl:grid @2xl:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_6rem] @2xl:items-center @2xl:gap-x-4";
  return (
    <div aria-hidden className="@container">
      <div className="overflow-hidden rounded-2xl bg-card">
        <div className={`hidden min-h-10 px-4 ${grid} @2xl:grid`}>
          <Skeleton className="h-3 w-10 rounded-full" />
          <Skeleton className="h-3 w-12 rounded-full" />
          <Skeleton className="h-3 w-12 rounded-full" />
          <Skeleton className="h-3 w-12 rounded-full" />
          <Skeleton className="h-3 w-10 rounded-full" />
        </div>
        <ul className="divide-y divide-border">
          {Array.from({ length: rows }, (_, index) => (
            <li
              key={index}
              className={`min-h-12 px-4 py-2.5 ${grid} flex items-center gap-3 @2xl:grid`}
            >
              <Skeleton className="h-3 w-10 rounded-full @2xl:block hidden" />
              <span className="grid min-w-0 flex-1 gap-2 @2xl:contents">
                <Skeleton className="h-3 w-3/4 rounded-full" />
                <Skeleton className="h-3 w-3/5 rounded-full @2xl:hidden" />
              </span>
              <Skeleton className="h-3 w-4/5 rounded-full @2xl:block hidden" />
              <Skeleton className="h-3 w-3/5 rounded-full @2xl:block hidden" />
              <Skeleton className="h-5 w-14 rounded-full @2xl:block hidden" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
