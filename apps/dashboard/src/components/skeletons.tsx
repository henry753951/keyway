import { Skeleton } from "@/ui/skeleton";
import { sectionSurface } from "@/ui/list";
export { ListSkeleton, RowSkeleton } from "@/ui/skeleton";

/**
 * A placeholder shaped like a DataTable: a column header and rows on one surface, the grid at
 * wide sizes and compact rows below 672 px (the same breakpoint as the table itself).
 */
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  const grid =
    "@2xl:grid @2xl:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_6rem] @2xl:items-center @2xl:gap-x-4";
  return (
    <div aria-hidden className="@container">
      <div className={sectionSurface}>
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
