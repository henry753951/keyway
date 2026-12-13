import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { NavigationRow, Section, sectionSurface, ValueRow } from "@/ui/list";
import { PageState } from "@/ui/loading";
import { RowSkeleton, rowSkeletonShapes } from "@/ui/skeleton";
import { statusDot, type StatusTone } from "@/ui/status-text";
import { AppLink } from "@/ui/navigation/link";
import { cn } from "@/ui/lib/utils";
import type { Attention } from "./model";

/**
 * A titled group of an overview, with a link to the page that has all of it. Its children are
 * rows (OverviewRow, OverviewNote, SectionState). The link is drawn no taller than the caption
 * line (its 44 px target reaches past it), so groups with and without one start level.
 */
export function OverviewSection({
  title,
  more,
  children,
  className,
}: {
  title: string;
  more?: { href: string; label: string };
  children: ReactNode;
  className?: string;
}) {
  return (
    <Section
      caption={title}
      className={cn("mb-0 min-w-0", className)}
      action={
        more && (
          <AppLink
            href={more.href}
            className="group relative -mr-2 inline-flex min-h-7 items-center gap-0.5 rounded-full px-2.5 text-[13px] text-link before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-[''] hover:bg-muted focus-visible:bg-muted focus-inset"
          >
            {more.label}
            <ChevronRight
              className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden
            />
          </AppLink>
        )
      }
    >
      {children}
    </Section>
  );
}

/** A row that leads somewhere: a state dot, a title, a quiet line, a value and the chevron. */
export function OverviewRow({
  href,
  tone,
  title,
  detail,
  trailing,
}: {
  href: string;
  tone?: StatusTone;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <NavigationRow
      href={href}
      leading={
        tone && <span aria-hidden className={cn("block size-2 rounded-full", statusDot[tone])} />
      }
      title={title}
      subtitle={detail}
      value={trailing}
    />
  );
}

/** One quiet line in place of rows (nothing to show, not set up). */
export function OverviewNote({ children }: { children: ReactNode }) {
  return <ValueRow label={children} disabled />;
}

const toneOf: Record<Attention["tone"], StatusTone> = { bad: "bad", warn: "warn", info: "pending" };

/** 需要處理 rows: each item says what and leads to where it is fixed. */
export function AttentionRows({ items }: { items: Attention[] }) {
  return items.map((item) => (
    <OverviewRow
      key={item.id}
      href={item.href}
      tone={toneOf[item.tone]}
      title={item.title}
      detail={item.detail}
      trailing={<span className="hidden sm:inline">{item.action}</span>}
    />
  ));
}

/**
 * A health tile: one number that says how much there is, a quiet line under it, and the whole
 * tile leads to the page that has it. Colour only for a problem (`tone`), never for "all well".
 */
export function HealthTile({
  href,
  label,
  value,
  unit,
  footnote,
  tone = "quiet",
}: {
  href: string;
  label: string;
  /** A number, or a short word; "…" while it loads, "—" when not set up. */
  value: string;
  unit?: string;
  footnote?: string;
  tone?: "quiet" | "bad" | "warn";
}) {
  return (
    <AppLink
      href={href}
      className={cn(
        sectionSurface,
        "group flex min-h-[120px] flex-col gap-1.5 p-4 transition-transform duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 focus-inset",
      )}
    >
      <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          "mt-auto flex items-baseline gap-1 text-[30px] leading-none font-semibold tabular-nums",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warning",
        )}
      >
        {value}
        {unit && <span className="text-[15px] font-normal text-muted-foreground">{unit}</span>}
      </span>
      <span
        className={cn(
          "min-h-[18px] text-[13px] text-muted-foreground",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warning",
        )}
      >
        {footnote ?? ""}
      </span>
    </AppLink>
  );
}

/**
 * A section's own state, through the shared PageState inside the group: value-row placeholders
 * once the read has taken longer than LOADING_DELAY_MS (nothing before, so a fast read never
 * flashes), held at least LOADING_MIN_MS, then the rows fade in; one quiet line when it failed.
 * Keep it the group's only child in every state, so loading and ready are one PageState.
 */
export function SectionState({
  status,
  error,
  rows = 2,
  children,
}: {
  status: "loading" | "error" | "ready";
  error: string;
  rows?: number;
  /** The rows, once `status` is "ready". */
  children?: ReactNode;
}) {
  return (
    <PageState
      status={status === "loading" ? "loading" : "ready"}
      skeleton={Array.from({ length: rows }, (_, index) => (
        <RowSkeleton key={index} index={index} {...rowSkeletonShapes.value} />
      ))}
    >
      {status === "error" ? <OverviewNote>{error}</OverviewNote> : children}
    </PageState>
  );
}
