import { ArrowUpDown, ChevronDown, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ToolbarOption = { value: string; label: string };
export type ToolbarFilter = {
  /** Its name for screen readers, e.g. 「狀態」. */
  label: string;
  options: ToolbarOption[];
  /** The option meaning "no filter" comes first, e.g. `{ value: "all", label: "全部" }`. */
  value: string;
  onChange: (value: string) => void;
};

/**
 * Search, filter chips and sort above a list (docs/UI-PATTERNS.md §1a). Sticky: it stays under
 * the nav bar while the list scrolls, so render it as a direct child of the page. Keep the
 * state in the URL with `useListQuery`; the list below stays `Rows` / `ResourceList`.
 *
 * - `search`: `{ value, onChange, placeholder }`.
 * - `filters`: chip groups; one value each.
 * - `sort`: `{ value, options, onChange }`, a menu behind one button.
 * - `trailing`: e.g. a RefreshButton.
 */
export function ListToolbar({
  search,
  filters = [],
  sort,
  trailing,
  className,
}: {
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  filters?: ToolbarFilter[];
  sort?: { value: string; options: ToolbarOption[]; onChange: (value: string) => void };
  trailing?: ReactNode;
  className?: string;
}) {
  const sortLabel = sort?.options.find((option) => option.value === sort.value)?.label;
  return (
    <div
      data-scroll-inset
      className={cn(
        "sticky top-[var(--sticky-top)] z-20 -mx-4 mb-3 grid gap-2.5 bg-background px-4 py-2 sm:mx-0 sm:px-0",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        {search && (
          <label className="relative flex h-10 min-w-0 flex-1 items-center rounded-full bg-muted/70 focus-within:ring-2 focus-within:ring-ring/40 sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3.5 size-4 text-muted-foreground"
              aria-hidden
            />
            <span className="sr-only">{search.placeholder}</span>
            <input
              type="search"
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
              placeholder={search.placeholder}
              className="h-full w-full min-w-0 rounded-full bg-transparent pr-9 pl-10 text-[15px] outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {search.value && (
              <button
                type="button"
                aria-label="清除搜尋"
                onClick={() => search.onChange("")}
                className="absolute right-1 grid size-8 place-items-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </label>
        )}
        {sort && (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground data-[state=open]:bg-muted"
              aria-label={`排序：${sortLabel ?? ""}`}
            >
              <ArrowUpDown className="size-4" aria-hidden />
              <span className="hidden sm:inline">{sortLabel}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                排序
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup value={sort.value} onValueChange={sort.onChange}>
                {sort.options.map((option) => (
                  <DropdownMenuRadioItem key={option.value} value={option.value}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {trailing && <div className="ml-auto flex shrink-0 items-center">{trailing}</div>}
      </div>
      {filters.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {filters.map((filter) => (
            <div key={filter.label} className="contents">
              {/* On a phone a long group is one menu pill, so the row fits without sideways scrolling. */}
              {filter.options.length > PHONE_CHIPS && <FilterMenu filter={filter} />}
              <fieldset
                className={cn(
                  "m-0 flex-wrap gap-1 border-0 p-0",
                  filter.options.length > PHONE_CHIPS ? "hidden sm:flex" : "flex",
                )}
              >
                <legend className="sr-only">{filter.label}</legend>
                {filter.options.map((option) => {
                  const on = option.value === filter.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => filter.onChange(option.value)}
                      className={cn(
                        "h-8 rounded-full px-3 text-[13px] whitespace-nowrap transition-colors focus-inset pointer-coarse:h-9",
                        on
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </fieldset>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Groups with more options than this show as a menu on phones. */
const PHONE_CHIPS = 3;

function FilterMenu({ filter }: { filter: ToolbarFilter }) {
  const current = filter.options.find((option) => option.value === filter.value);
  const filtered = filter.value !== filter.options[0]?.value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${filter.label}：${current?.label ?? ""}`}
        className={cn(
          "inline-flex h-9 max-w-full min-w-0 items-center gap-1 rounded-full px-3 text-[13px] whitespace-nowrap focus-inset data-[state=open]:bg-muted sm:hidden",
          filtered ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground",
        )}
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {filter.label}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter.value} onValueChange={filter.onChange}>
          {filter.options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
