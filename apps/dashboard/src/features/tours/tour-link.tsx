import { Compass } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/lib/utils";
import type { TourId } from "./catalog";
import { startTour, useTourAvailable } from "./store";

/**
 * 「帶我做一次」: starts tour `id` (documentation pages, empty states, 開始使用). Renders nothing
 * when the tour is not available to this person.
 */
export function TourLink({
  id,
  children = "帶我做一次",
  className,
  variant = "outline",
  onStart,
}: {
  id: TourId;
  children?: ReactNode;
  className?: string;
  variant?: "default" | "outline" | "ghost" | "link";
  /** Before the tour starts (e.g. closing the panel the link sits in). */
  onStart?: () => void;
}) {
  const available = useTourAvailable(id);
  if (!available) return null;
  return (
    <Button
      type="button"
      variant={variant}
      className={cn("rounded-full", className)}
      onClick={() => {
        onStart?.();
        startTour(id);
      }}
    >
      <Compass aria-hidden />
      {children}
    </Button>
  );
}
