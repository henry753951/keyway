import { Loader2, RotateCw } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { MoreStatus } from "@/hooks/use-cursor-list";
import { cn } from "@/lib/utils";

/**
 * The end of a paged list: loads the next page when it comes within `rootMargin` of the
 * viewport (or of a clipping scroll container), a quiet row while it loads, and an inline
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
        className={cn(
          "flex items-center justify-center gap-2 py-4 text-[13px] text-muted-foreground",
          className,
        )}
      >
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        載入中…
      </div>
    );
  return <div ref={sentinel} aria-hidden className={cn("h-px", className)} />;
}
