import { RotateCw } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { Button } from "./button.js";
import { cn } from "./lib/utils.js";
import { DelayedSpinner } from "./loading.js";

/** Whether the next page of a list is loading, failed, or idle. */
export type MoreStatus = "idle" | "loading" | "error";

/**
 * The end of a paged list: loads the next page when it comes within `rootMargin` of the
 * viewport (or of a clipping scroll container), a quiet row while it loads (a spinner only
 * after LOADING_DELAY_MS, no text: DESIGN.md §6.1), and an inline
 * retry when it failed. Renders nothing once the list is complete.
 */
export function AutoLoadRow({
  hasMore,
  status,
  count,
  onLoad,
  onRetry,
  errorText = "無法載入更多，請再試一次。",
  rootMargin = "0px 0px 800px 0px",
  className,
}: {
  hasMore: boolean;
  status: MoreStatus;
  /** Items shown; a new value re-checks the sentinel, so a short page keeps loading. */
  count: number;
  onLoad: () => void;
  onRetry: () => void;
  errorText?: string;
  rootMargin?: string;
  className?: string;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const load = useEffectEvent(onLoad);

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || status !== "idle" || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load();
      },
      { rootMargin },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, status, count, rootMargin]);

  if (!hasMore) return null;
  if (status === "error")
    return (
      <div
        className={cn(
          "flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-4 text-[13px] text-muted-foreground",
          className,
        )}
      >
        <output>{errorText}</output>
        <Button variant="ghost" size="sm" className="rounded-full" onClick={onRetry}>
          <RotateCw aria-hidden />
          重試
        </Button>
      </div>
    );
  if (status === "loading")
    return (
      <div
        aria-busy="true"
        className={cn("flex min-h-12 items-center justify-center text-muted-foreground", className)}
      >
        <output className="sr-only">正在載入更多</output>
        <DelayedSpinner pending className="size-4" />
      </div>
    );
  return <div ref={sentinel} aria-hidden className={cn("h-px", className)} />;
}
