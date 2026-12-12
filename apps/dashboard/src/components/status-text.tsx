import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
/** good: fine · pending: in progress, nothing to do · warn: will retry · bad: needs someone. */
export type StatusTone = "good" | "pending" | "warn" | "bad" | "quiet";

const text: Record<StatusTone, string> = {
  good: "text-success",
  pending: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
  quiet: "text-muted-foreground",
};
export const statusDot: Record<StatusTone, string> = {
  good: "bg-success",
  pending: "bg-primary",
  warn: "bg-warning",
  bad: "bg-destructive",
  quiet: "bg-muted-foreground/40",
};

/** A coloured dot and a word; the word carries the meaning, the colour only repeats it. */
export function StatusText({
  label,
  tone,
  className,
}: {
  label: ReactNode;
  tone: StatusTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap",
        text[tone],
        className,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", statusDot[tone])} aria-hidden />
      {label}
    </span>
  );
}
