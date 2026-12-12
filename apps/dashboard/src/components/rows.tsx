import { ChevronRight, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";

/**
 * Rows separated by hairlines between them only (no outer frame), edge to edge on phones: the
 * page's side padding is cancelled below `sm`, so each row's own padding lines up with the
 * text around it. The shared list for every page.
 * Inside a sheet, pass `bleed="sheet"` (its body is padded 20 px, not 16 px).
 */
/** The same frameless list on an element that cannot be `Rows` (a virtual list, a `dl` const). */
export const rowsClass = "-mx-4 divide-y divide-border sm:mx-0";

export function Rows({
  label,
  children,
  as: Tag = "ul",
  bleed = "page",
  className,
}: {
  label?: string;
  children: ReactNode;
  as?: "ul" | "ol" | "dl" | "div";
  bleed?: "page" | "sheet";
  className?: string;
}) {
  return (
    <Tag
      aria-label={label}
      className={cn(bleed === "sheet" ? "-mx-5 divide-y divide-border" : rowsClass, className)}
    >
      {children}
    </Tag>
  );
}

/**
 * One row of a resource list that opens the resource's page: a leading icon or avatar, the
 * name with chips beside it, one quiet line below. Rises in once on a first load only
 * (`appear`), so a filter or a tab switch shows rows at once. Frameless; edge to edge on phones.
 */
export function ResourceRow({
  href,
  onNavigate,
  leading,
  title,
  trailing,
  meta,
  index = 0,
  appear = false,
  muted = false,
  as = "li",
}: {
  href: string;
  /** Instead of the app's router (a section's own nested pages). */
  onNavigate?: () => void;
  leading: ReactNode;
  title: ReactNode;
  /** Chips or a status after the title. */
  trailing?: ReactNode;
  meta?: ReactNode;
  index?: number;
  appear?: boolean;
  /** Greyed (switched off or disabled). */
  muted?: boolean;
  /** `div` inside a list that already draws the `li` (VirtualList). */
  as?: "li" | "div";
}) {
  const reduced = useReducedMotion();
  const Item = as === "div" ? m.div : m.li;
  return (
    <Item
      initial={reduced || !appear ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
    >
      <AppLink
        href={href}
        onNavigate={onNavigate}
        className="group flex min-h-16 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        <span className={cn("shrink-0", muted && "opacity-50")}>{leading}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span
              className={cn(
                "text-[15px] font-medium break-words",
                muted && "text-muted-foreground",
              )}
            >
              {title}
            </span>
            {trailing}
          </span>
          {meta && (
            <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground [overflow-wrap:anywhere]">
              {meta}
            </span>
          )}
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      </AppLink>
    </Item>
  );
}

/** The usual leading tile of a ResourceRow: an icon on a soft square. */
export function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="grid size-10 place-items-center rounded-2xl bg-muted text-foreground/80">
      <Icon className="size-5" aria-hidden />
    </span>
  );
}
