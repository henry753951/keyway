import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { useFlowDialog } from "./flow-dialog.js";
import { InfoTip } from "./info-tip.js";
import { cn } from "./lib/utils.js";

/**
 * Where a create flow stands (docs/CONSOLE-IA.md §3.5: steps, then review, then create). Wide
 * screens list every step by name; phones show 「第 2 步，共 4 步」 and a bar. Steps already
 * done can be revisited with `onSelect`; later ones open only through the form's 下一步, so its
 * checks run. In a FlowDialog the list keeps to one line: the joins between steps share the width.
 */
export function StepList({
  steps,
  current,
  onSelect,
  className,
}: {
  steps: readonly string[];
  current: number;
  onSelect?: (index: number) => void;
  className?: string;
}) {
  const oneLine = useFlowDialog() !== null;
  return (
    <nav aria-label="步驟" className={cn("mb-6", className)}>
      <p className="mb-2 text-[13px] text-muted-foreground sm:hidden" aria-hidden>
        第 {current + 1} 步，共 {steps.length} 步
      </p>
      <div className="flex gap-1.5 sm:hidden" aria-hidden>
        {steps.map((step, index) => (
          <span
            key={step}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors motion-reduce:transition-none",
              index <= current ? "bg-primary" : "bg-muted",
            )}
          />
        ))}
      </div>
      <ol
        className={cn(
          "sr-only items-center gap-x-1 gap-y-2 sm:not-sr-only sm:flex",
          oneLine ? "flex-nowrap" : "flex-wrap",
        )}
      >
        {steps.map((step, index) => {
          const done = index < current;
          const here = index === current;
          const body = (
            <>
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold tabular-nums transition-colors motion-reduce:transition-none",
                  here
                    ? "bg-primary text-primary-foreground"
                    : done
                      ? "bg-primary/12 text-primary"
                      : "bg-muted text-muted-foreground",
                )}
                aria-hidden
              >
                {done ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span className={cn(here ? "font-medium text-foreground" : "text-muted-foreground")}>
                {step}
              </span>
              <span className="sr-only">{done ? "（完成）" : here ? "（目前）" : ""}</span>
            </>
          );
          return (
            <li
              key={step}
              aria-current={here ? "step" : undefined}
              className={cn(
                "flex items-center gap-1",
                oneLine && index < steps.length - 1 && "min-w-0 flex-1",
              )}
            >
              {done && onSelect ? (
                <button
                  type="button"
                  onClick={() => onSelect(index)}
                  className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full pr-2.5 pl-1 whitespace-nowrap text-sm hover:bg-muted focus-inset"
                >
                  {body}
                </button>
              ) : (
                <span className="inline-flex h-9 shrink-0 items-center gap-2 pr-2.5 pl-1 text-sm whitespace-nowrap">
                  {body}
                </span>
              )}
              {index < steps.length - 1 && (
                <span
                  className={cn("mx-1 h-px bg-border", oneLine ? "min-w-2 flex-1" : "w-5 lg:w-8")}
                  aria-hidden
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The current step's name under the step list, with its explanation behind an ⓘ. */
export function StepHeading({ title, info }: { title: string; info?: ReactNode }) {
  return (
    <h2 className="mb-5 text-lg font-semibold tracking-tight">
      {title}
      {info && <InfoTip label={title}>{info}</InfoTip>}
    </h2>
  );
}
