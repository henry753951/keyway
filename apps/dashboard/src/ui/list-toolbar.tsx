import { ListFilter, Search, X } from "lucide-react";
import { Bleed } from "./bleed.js";
import { useId, useState, type ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./sheet.js";
import { Popover, PopoverContent, PopoverTrigger } from "./popover.js";
import { useMediaQuery } from "./hooks/use-media-query.js";
import { cn } from "./lib/utils.js";
import { ChoiceRows } from "./choice-rows.js";
import { ActionRow, Section } from "./list.js";
import { Segmented, type SegmentedOption } from "./segmented.js";
import { controlHeight, toolbarGap, toolbarPad } from "./tokens.js";

export type ToolbarOption = { value: string; label: string };
export type ToolbarFilter = {
  /** The group's name, e.g. 「狀態」. */
  label: string;
  /** The first option means "no filter", e.g. `{ value: "all", label: "全部" }`. */
  options: ToolbarOption[];
  value: string;
  onChange: (value: string) => void;
  /** A row after the choices that opens a picker (「選擇成員…」); the panel closes first. */
  more?: { label: string; onSelect: () => void };
};
/** A filter set elsewhere (a link, a row): only its chip, with a ×. */
export type ToolbarChip = { label: string; onClear: () => void };

/**
 * The bar above a list (DESIGN.md §7). Sticky: render it as a direct child of the page, under
 * the `PageHeader`. Page actions (＋, ⋯) are not here: they belong in the nav bar
 * (`PageHeader` `actions`).
 *
 * - `search`: a field on its own row. Its trailing end holds the filter icon, which opens the
 *   filter groups and the sort order (a bottom sheet on phones, a popover from 640 px). A small
 *   badge on the icon counts the filters that are on.
 * - Active filters show as removable tokens on one sideways line, only while any are on.
 * - `scopes`: 2–4 primary scopes (收件匣 / 已加星號 / 封存) as a segmented control on its own
 *   row under the search, the full width on phones. More choices than that are a filter.
 * - `chips`: filters set elsewhere (a link), shown and counted with the others.
 *
 * Keep the state in the URL. Refresh is automatic; there is no refresh button.
 */
export function ListToolbar<S extends string = string>({
  search,
  trailing,
  filters = [],
  sort,
  scopes,
  chips = [],
  tour,
  placement = "page",
  className,
}: {
  trailing?: ReactNode;
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  filters?: ToolbarFilter[];
  sort?: ToolbarSort;
  scopes?: {
    label: string;
    value: S;
    options: readonly SegmentedOption<S>[];
    onChange: (value: S) => void;
  };
  chips?: ToolbarChip[];
  /** A `data-tour` anchor on the bar. */
  tour?: string;
  /**
   * `bar`: inside a split view pane's bar (`Pane`), which already stays put: not sticky, no
   * backdrop of its own, the pane's padding.
   */
  placement?: "page" | "bar";
  className?: string;
}) {
  const active = activeFilters(filters, chips);
  const hasPanel = filters.length > 0 || Boolean(sort);
  const filter = hasPanel ? (
    <FilterButton filters={filters} sort={sort} count={active.length} inField={Boolean(search)} />
  ) : null;
  return (
    <div
      data-tour={tour}
      data-list-toolbar=""
      className={cn(
        placement === "bar"
          ? "grid min-w-0 flex-1 gap-2 py-1.5"
          : [
              "sticky top-[var(--sticky-top)] isolate z-20 -mx-4 grid gap-2 px-4 sm:mx-0 sm:px-0",
              toolbarPad,
              toolbarGap,
            ],
        className,
      )}
    >
      {/* The bar's backdrop spans the content area; its controls stay on the column. */}
      {placement === "page" && <Bleed />}
      {search ? (
        <SearchField
          {...search}
          trailing={
            trailing ? (
              <>
                {filter}
                {trailing}
              </>
            ) : (
              filter
            )
          }
        />
      ) : (
        (filter || trailing) && (
          <div className="flex justify-end">
            {filter}
            {trailing}
          </div>
        )
      )}
      {scopes && (
        <Segmented
          label={scopes.label}
          value={scopes.value}
          options={scopes.options}
          onChange={scopes.onChange}
          stretch
          className="sm:w-auto sm:max-w-md"
        />
      )}
      {active.length > 0 && (
        <ul aria-label="已套用的篩選" className="rail -mx-4 flex gap-1.5 px-4 sm:mx-0 sm:px-0">
          {active.map((chip) => (
            <li key={chip.label} className="shrink-0">
              <ActiveChip {...chip} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The sort order offered in the filter panel. */
export type ToolbarSort = {
  value: string;
  options: ToolbarOption[];
  onChange: (value: string) => void;
};

/** The filters that are on (not their first, "no filter" option), then `chips`. */
export function activeFilters(filters: ToolbarFilter[], chips: ToolbarChip[] = []): ToolbarChip[] {
  return [
    ...filters
      .filter((filter) => filter.value !== filter.options[0]?.value)
      .map((filter) => ({
        label: filter.options.find((option) => option.value === filter.value)?.label ?? "",
        onClear: () => filter.onChange(filter.options[0]!.value),
      })),
    ...chips,
  ];
}

function SearchField({
  value,
  onChange,
  placeholder,
  trailing,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** The filter icon, at the field's end. */
  trailing?: ReactNode;
}) {
  return (
    <div
      className={cn(
        // Focus stays inside the pill (DESIGN.md §10): the caret and a hairline of its own edge.
        "relative flex min-w-0 items-center rounded-full bg-muted/70 transition-shadow has-[input:focus]:inset-ring has-[input:focus]:inset-ring-ring/60",
        controlHeight,
      )}
    >
      <label className="flex h-full min-w-0 flex-1 items-center">
        <Search
          className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
          aria-hidden
        />
        <span className="sr-only">{placeholder}</span>
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          enterKeyHint="search"
          className="h-full w-full min-w-0 rounded-full bg-transparent pr-2 pl-9 text-base outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      {value && (
        <button
          type="button"
          aria-label="清除搜尋"
          onClick={() => onChange("")}
          className="relative grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground focus-inset before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
      {trailing && <span className="mr-0.5 flex shrink-0 items-center">{trailing}</span>}
      {!value && !trailing && <span className="w-2 shrink-0" aria-hidden />}
    </div>
  );
}

function ActiveChip({ label, onClear }: ToolbarChip) {
  return (
    <span className="inline-flex h-8 items-center gap-0.5 rounded-full bg-accent pr-0.5 pl-3 text-[13px] font-medium whitespace-nowrap text-accent-foreground">
      {label}
      <button
        type="button"
        onClick={onClear}
        aria-label={`移除篩選：${label}`}
        className="relative grid size-7 place-items-center rounded-full before:absolute before:-inset-1.5 before:content-[''] focus-inset hover:bg-foreground/10"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

/**
 * The filter icon (at the search field's end, or alone at the bar's end) with a small badge
 * counting the filters that are on; the panel holds the groups and the sort order.
 */
function FilterButton({
  filters,
  sort,
  count,
  inField,
}: {
  filters: ToolbarFilter[];
  sort?: ToolbarSort;
  count: number;
  inField: boolean;
}) {
  const wide = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = useState(false);
  const button = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={count ? `篩選（${count} 個條件）` : "篩選"}
      title="篩選"
      onClick={wide ? undefined : () => setOpen(true)}
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full transition-colors before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 before:content-['']",
        "focus-inset data-[state=open]:bg-foreground/[0.06]",
        inField ? "size-8" : cn(controlHeight, "aspect-square bg-muted/70"),
        count ? "text-link" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <ListFilter className="size-[18px]" aria-hidden />
      {count > 0 && (
        <span
          aria-hidden
          className={cn(
            "absolute grid place-items-center rounded-full bg-link font-semibold text-white tabular-nums",
            // In the field the badge stays inside its rounded edge, clear of the glyph's lines.
            inField
              ? "top-0.5 right-0.5 h-3.5 min-w-3.5 px-0.5 text-[9.5px] leading-none"
              : "top-0 right-0 h-4 min-w-4 px-1 text-[10.5px] leading-none",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
  const panel = (
    <FilterPanel filters={filters} sort={sort} onDone={() => setOpen(false)} inPopover={wide} />
  );
  if (wide)
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{button}</PopoverTrigger>
        <PopoverContent
          align="end"
          className="max-h-[min(70vh,var(--radix-popover-content-available-height))] w-80 overflow-y-auto overscroll-contain bg-background p-3"
        >
          {panel}
        </PopoverContent>
      </Popover>
    );
  return (
    <>
      {button}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="gap-0 rounded-t-[28px] border-0 [--sheet-max:85dvh]"
        >
          <SheetHeader className="flex-row items-center justify-between gap-2 px-4 pt-3 pb-2">
            <span
              aria-hidden
              className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-muted"
            />
            <ResetButton filters={filters} />
            <SheetTitle className="text-[17px]">篩選</SheetTitle>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="-mr-1 inline-flex min-h-11 items-center rounded-full px-3 text-[17px] font-semibold text-link hover:bg-muted"
            >
              完成
            </button>
            <SheetDescription className="sr-only">選擇要顯示的項目與排序</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
            {panel}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function ResetButton({ filters }: { filters: ToolbarFilter[] }) {
  const on = filters.some((filter) => filter.value !== filter.options[0]?.value);
  return (
    <button
      type="button"
      disabled={!on}
      onClick={() => filters.forEach((filter) => filter.onChange(filter.options[0]!.value))}
      className="-ml-1 inline-flex min-h-11 items-center rounded-full px-3 text-[17px] text-link hover:bg-muted disabled:text-muted-foreground/60 disabled:hover:bg-transparent"
    >
      重設
    </button>
  );
}

/** The groups as choice rows in sections, then the sort order. */
function FilterPanel({
  filters,
  sort,
  onDone,
  inPopover,
}: {
  filters: ToolbarFilter[];
  sort?: ToolbarSort;
  onDone: () => void;
  inPopover: boolean;
}) {
  const id = useId();
  return (
    <div className="grid">
      {inPopover && (
        <div className="mb-1 flex min-h-9 items-center justify-between px-1">
          <span className="text-[15px] font-semibold">篩選</span>
          <span className="flex items-center gap-1">
            <ResetButton filters={filters} />
            <button
              type="button"
              onClick={onDone}
              className="-mr-1 inline-flex min-h-9 items-center rounded-full px-2.5 text-[15px] font-semibold text-link hover:bg-muted"
            >
              完成
            </button>
          </span>
        </div>
      )}
      {filters.map((filter) => (
        <Section key={filter.label} caption={filter.label} className="mb-4 last:mb-0">
          <ChoiceRows
            name={`${id}-${filter.label}`}
            value={filter.value}
            options={filter.options}
            onChange={filter.onChange}
          />
          {filter.more && (
            <ActionRow
              label={filter.more.label}
              onClick={() => {
                onDone();
                filter.more?.onSelect();
              }}
            />
          )}
        </Section>
      ))}
      {sort && (
        <Section caption="排序" className="mb-0">
          <ChoiceRows
            name={`${id}-sort`}
            value={sort.value}
            options={sort.options}
            onChange={sort.onChange}
          />
        </Section>
      )}
    </div>
  );
}
