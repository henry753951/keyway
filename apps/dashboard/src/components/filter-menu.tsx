import { ChevronDown, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * One filter of a table as a pill: its name, or its chosen value when set (accent), a menu of
 * choices behind it. Many choices fit where a chip row would not (the audit log's 動作).
 */
export function FilterMenu({
  label,
  value,
  options,
  onChange,
  allLabel,
  extra,
}: {
  label: string;
  value: string;
  /** The empty value means no filter and is offered first as `allLabel`. */
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  allLabel: string;
  /** More menu items below the choices (e.g. 「選擇成員…」). */
  extra?: ReactNode;
}) {
  const chosen = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] whitespace-nowrap transition-colors focus-inset data-[state=open]:ring-2 data-[state=open]:ring-ring/30",
          chosen && value
            ? "bg-accent font-medium text-accent-foreground"
            : "bg-muted/70 text-muted-foreground hover:text-foreground",
        )}
        aria-label={`${label}：${chosen && value ? chosen.label : allLabel}`}
      >
        {chosen && value ? chosen.label : label}
        <ChevronDown className="size-3.5 opacity-70" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60vh] w-52 overflow-y-auto">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {label}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {extra && (
          <>
            <DropdownMenuSeparator />
            {extra}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { DropdownMenuItem as FilterMenuItem };

/** A filter set elsewhere (a link, a row click) that has no menu: its words and a ×. */
export function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-accent pr-1 pl-3 text-[13px] font-medium whitespace-nowrap text-accent-foreground">
      {label}
      <button
        type="button"
        onClick={onClear}
        aria-label={`移除篩選：${label}`}
        className="grid size-7 place-items-center rounded-full hover:bg-foreground/10"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}
