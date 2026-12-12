import { ChevronRight, type LucideIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Tone = "warn" | "bad";

/** One entry in 應用目錄 or 自架服務: icon, name, address, quiet columns and its state. */
export type CatalogRow = {
  id: string;
  href: string;
  icon: LucideIcon;
  /** The icon's colour (one per kind). */
  iconClass: string;
  title: string;
  /** Shown in full on wide screens, cut on phones. */
  address: string;
  /** Quieter text after the address, e.g. "→ 10.0.50.20:8888" or the owner. */
  detail?: string;
  /** Aligned columns on wide screens (type, ingress, access); read out on phones. */
  columns?: { label: string; sub?: string; tone?: Tone }[];
  /** States worth noticing (待套用, 未啟用), as small text at the end. */
  /** `title` is the full wording when the label is a shortened one. */
  status?: { label: string; tone?: Tone; title?: string }[];
  /** Switched off: dimmed. */
  muted?: boolean;
};

const toneText: Record<Tone, string> = { warn: "text-warning", bad: "text-destructive" };
const toneDot: Record<Tone, string> = { warn: "bg-warning", bad: "bg-destructive" };

/**
 * The list behind both catalog pages: one quiet row per entry, hairlines between rows, the
 * whole row a link. Edge to edge on phones; `columns` widths are shared by every row.
 */
export function CatalogRows({
  label,
  rows,
  columnWidths = [],
  onOpen,
}: {
  label: string;
  rows: CatalogRow[];
  /** One width class per column, from md up, e.g. ["md:w-32"]. */
  columnWidths?: string[];
  onOpen: (id: string) => void;
}) {
  function open(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen(id);
  }
  return (
    <ul aria-label={label} className="-mx-4 sm:-mx-3">
      {rows.map((row) => {
        const Icon = row.icon;
        return (
          <li
            key={row.id}
            className="relative before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 first:before:hidden sm:before:inset-x-3"
          >
            <a
              href={row.href}
              onClick={(event) => open(event, row.id)}
              className="group flex min-h-15 items-center gap-3.5 px-4 py-2.5 transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset sm:rounded-xl sm:px-3"
            >
              <Icon
                className={cn(
                  "size-[18px] shrink-0",
                  row.muted ? "text-muted-foreground/60" : row.iconClass,
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                {/* A switched-off entry reads lighter by weight and colour, not by fading. */}
                <span
                  className={cn(
                    "block truncate text-[15px] leading-snug",
                    row.muted ? "text-muted-foreground" : "font-medium",
                  )}
                >
                  {row.title}
                </span>
                <span className="block truncate text-[12.5px] leading-snug text-muted-foreground">
                  <span className="font-mono">{row.address}</span>
                  {row.detail && (
                    <span className="ml-2 hidden text-muted-foreground sm:inline">
                      {row.detail}
                    </span>
                  )}
                </span>
              </span>
              {row.columns?.map((column, index) => (
                <Cell key={index} className={columnWidths[index]}>
                  <span className={cn(column.tone && toneText[column.tone])}>{column.label}</span>
                  {column.sub && <span className="text-muted-foreground"> {column.sub}</span>}
                </Cell>
              ))}
              <span className="flex max-w-32 min-w-0 shrink-0 flex-col items-end gap-0.5 text-[12px] leading-tight sm:w-28 sm:items-start">
                {row.status?.map((state) => (
                  <span
                    key={state.label}
                    title={state.title}
                    className={cn(
                      "inline-flex max-w-full min-w-0 items-center gap-1.5 whitespace-nowrap",
                      state.tone ? toneText[state.tone] : "text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        state.tone ? toneDot[state.tone] : "bg-muted-foreground/40",
                      )}
                      aria-hidden
                    />
                    <span className="truncate">{state.label}</span>
                  </span>
                ))}
              </span>
              <ChevronRight
                className="hidden size-4 shrink-0 text-muted-foreground/50 transition-[transform,color] group-hover:translate-x-0.5 group-hover:text-muted-foreground sm:block"
                aria-hidden
              />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** A quiet column on wide screens; on phones it is read out but not shown. */
function Cell({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "sr-only text-[13px] text-muted-foreground md:not-sr-only md:block md:shrink-0 md:truncate",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A titled run of rows: the category (or 自架服務) and how many. */
export function RowGroup({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="mb-7" aria-label={title}>
      <h2 className="mb-1 flex items-baseline gap-2 text-[13px] font-medium text-foreground/75">
        {title}
        <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  );
}

/** Nothing to list: one plain line, a hint and (optionally) what to do. */
export function PlainEmpty({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-14 text-center">
      <p className="text-[15px] font-medium">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
