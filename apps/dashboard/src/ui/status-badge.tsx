import { cn } from "./lib/utils.js";

export type Tone = "good" | "warn" | "bad" | "neutral";

export function StatusBadge({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "good" && "bg-success-soft text-success",
        tone === "warn" && "bg-warning-soft text-warning",
        tone === "bad" && "bg-destructive/10 text-destructive",
        tone === "neutral" && "bg-muted text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          tone === "good" && "bg-success",
          tone === "warn" && "bg-warning",
          tone === "bad" && "bg-destructive",
          tone === "neutral" && "bg-muted-foreground/50",
        )}
      />
      {label}
    </span>
  );
}
