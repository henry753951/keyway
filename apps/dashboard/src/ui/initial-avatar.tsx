import { cn } from "./lib/utils.js";

/** A person's or app's initial in a round tile. */
export function InitialAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground",
        className,
      )}
    >
      {(name.trim() || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}
