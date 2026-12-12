import { Search } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pill tabs that page sideways when there are many, as on the website's lists.
 */
export function FilterTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  onSearch,
  filtered,
  trailing,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Phones: opens the search panel. */
  onSearch?: () => void;
  filtered?: boolean;
  trailing?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  const list = useRef<HTMLFieldSetElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const update = () =>
      setEdges({
        start: element.scrollLeft > 4,
        end: element.scrollLeft + element.clientWidth < element.scrollWidth - 4,
      });
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [options.length]);

  const fade = 28;
  const mask = `linear-gradient(to right, ${edges.start ? "transparent" : "#000"} 0, #000 ${fade}px, #000 calc(100% - ${fade}px), ${edges.end ? "transparent" : "#000"} 100%)`;

  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <fieldset
        ref={list}
        className="rail m-0 flex min-w-0 flex-1 snap-x snap-proximity scroll-px-2 gap-1 border-0 p-0"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        <legend className="sr-only">{label}</legend>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={checked}
              onClick={(event) => {
                onChange(option.value);
                event.currentTarget.scrollIntoView({
                  inline: "nearest",
                  block: "nearest",
                  behavior: reduced ? "auto" : "smooth",
                });
              }}
              className={cn(
                "relative h-9 shrink-0 snap-start rounded-full px-4 text-sm whitespace-nowrap transition-colors focus-inset pointer-coarse:h-10",
                checked
                  ? "font-medium text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {checked && (
                <m.span
                  layoutId={`filter-tab-${id}`}
                  className="absolute inset-0 rounded-full bg-primary"
                  transition={
                    reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }
                  }
                />
              )}
              <span className="relative">{option.label}</span>
            </button>
          );
        })}
      </fieldset>
      {trailing}
      {onSearch && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={filtered ? "搜尋與篩選（已套用）" : "搜尋與篩選"}
          onClick={onSearch}
          className="relative grid size-10 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition-transform active:scale-95 lg:hidden"
        >
          <Search className="size-[18px]" aria-hidden />
          {filtered && (
            <span className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-card" />
          )}
        </button>
      )}
    </div>
  );
}

/** A list item wrapper for card grids. */
export function CardItem({ children }: { index?: number; children: ReactNode }) {
  return <li className="min-w-0">{children}</li>;
}
