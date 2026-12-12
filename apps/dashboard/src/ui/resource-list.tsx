import { cn } from "./lib/utils.js";

/* Chips (a row's `badges`) and breakable addresses. The lists themselves are Sections of rows
 * (components/list.tsx). */

export type ChipTone = "good" | "warn" | "bad" | "info" | "neutral";
export type ResourceChip = { label: string; tone?: ChipTone };

const chipTone: Record<ChipTone, string> = {
  good: "bg-success-soft text-success",
  warn: "bg-warning-soft text-warning",
  bad: "bg-destructive/10 text-destructive",
  info: "bg-accent text-accent-foreground",
  neutral: "bg-muted text-muted-foreground",
};

/** An address that may wrap only after its separators: `notebook.` / `apps.` / `example.com`. */
export function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[.:@/])/);
  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {part}
          {index < parts.length - 1 && <wbr />}
        </span>
      ))}
    </>
  );
}

export function Chip({ label, tone = "neutral" }: ResourceChip) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap",
        chipTone[tone],
      )}
    >
      {label}
    </span>
  );
}
