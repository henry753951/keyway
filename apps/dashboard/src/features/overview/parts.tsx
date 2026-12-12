import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { statusDot, type StatusTone } from "@/components/status-text";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import type { Attention } from "./model";

/** A titled block of an overview, with a link to the page that has all of it. */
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
    <section aria-label={title} className={cn("min-w-0", className)}>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2 px-1">
        <h2 className="text-[13px] font-medium text-muted-foreground">{title}</h2>
        {more && (
          <AppLink
            href={more.href}
            className="group inline-flex items-center gap-0.5 rounded-full text-[13px] text-muted-foreground hover:text-foreground"
          >
            {more.label}
            <ChevronRight
              className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden
            />
          </AppLink>
        )}
      </div>
      {children}
    </section>
  );
}

/** A frameless row that leads somewhere: a dot, a title, a quiet line and the way to fix it. */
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
    <li>
      <AppLink
        href={href}
        className="group flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        {tone && (
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", statusDot[tone])} />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-medium text-pretty">{title}</span>
          {detail && (
            <span className="block truncate text-[13px] text-muted-foreground">{detail}</span>
          )}
        </span>
        {trailing && <span className="shrink-0 text-[13px] text-muted-foreground">{trailing}</span>}
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      </AppLink>
    </li>
  );
}

export const rowList = "-mx-4 divide-y divide-border sm:mx-0";

const toneOf: Record<Attention["tone"], StatusTone> = { bad: "bad", warn: "warn", info: "pending" };

/** 需要處理: each item says what and leads to where it is fixed. */
export function AttentionList({
  items,
  loading,
  empty,
}: {
  items: Attention[];
  /** Some reads have not answered yet: show a quiet placeholder instead of "nothing to do". */
  loading: boolean;
  empty: string;
}) {
  if (!items.length)
    return loading ? (
      <Skeleton className="h-14 rounded-2xl" />
    ) : (
      <p className="px-1 py-3 text-[14px] text-muted-foreground">{empty}</p>
    );
  return (
    <ul className={rowList}>
      {items.map((item) => (
        <OverviewRow
          key={item.id}
          href={item.href}
          tone={toneOf[item.tone]}
          title={item.title}
          detail={item.detail}
          trailing={<span className="hidden sm:inline">{item.action}</span>}
        />
      ))}
    </ul>
  );
}

/** A section's own state: a small skeleton while loading, one quiet line when it failed. */
export function SectionState({ status, error }: { status: "loading" | "error"; error: string }) {
  return status === "loading" ? (
    <div className="grid gap-2">
      <Skeleton className="h-12 rounded-2xl" />
      <Skeleton className="h-12 rounded-2xl" />
    </div>
  ) : (
    <p className="px-1 py-3 text-[14px] text-muted-foreground">{error}</p>
  );
}
