import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppLink } from "./navigation/link.js";
import { cn } from "./lib/utils.js";

export type Crumb = {
  label: string;
  href: string;
  /** Navigate with the section's own router instead of the app's (nested pages). */
  onNavigate?: () => void;
};

/**
 * Where a page sits: 管理主控台 › 伺服器 › 機器 › gpu-01. Every crumb but the last is a
 * link; the last is the page itself. On phones only the parent shows, as a back link. Ceremony
 * screens don't use it (they have their own explicit exits).
 */
export function Breadcrumbs({
  items,
  back,
  className,
}: {
  items: Crumb[];
  /**
   * From 1024 px: `‹ parent` before the trail (DESIGN.md §7), where the phone and tablet bar's
   * back link is not. `PageHeader` passes its parent (none on a product's own page).
   */
  back?: Crumb;
  className?: string;
}) {
  if (items.length < 2 && !back) return null;
  const parent = items[items.length - 2];
  return (
    <nav
      aria-label="頁面位置"
      className={cn("mb-2 min-h-7 items-center gap-x-3 text-[13px]", className)}
    >
      {back && <BackLink crumb={back} className="hidden lg:inline-flex" />}
      {parent && (
        <AppLink
          href={parent.href}
          onNavigate={parent.onNavigate}
          back
          className="group -ml-1 inline-flex min-h-9 items-center gap-0.5 rounded-full pr-2 text-muted-foreground hover:text-foreground sm:hidden"
        >
          <ChevronLeft
            className="size-4 transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none"
            aria-hidden
          />
          {parent.label}
        </AppLink>
      )}
      {items.length > 1 && (
        <ol className="hidden min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 sm:flex">
          {items.map((item, index) => {
            const last = index === items.length - 1;
            return (
              <li key={`${item.href}-${index}`} className="inline-flex min-w-0 items-center gap-1">
                {last ? (
                  <span aria-current="page" className="truncate font-medium text-foreground">
                    {item.label}
                  </span>
                ) : (
                  <>
                    <AppLink
                      href={item.href}
                      onNavigate={item.onNavigate}
                      back
                      className="truncate rounded text-muted-foreground hover:text-foreground focus-inset"
                    >
                      {item.label}
                    </AppLink>
                    <ChevronRight
                      className="size-3.5 shrink-0 text-muted-foreground/70"
                      aria-hidden
                    />
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );
}

/**
 * `‹ parent` on wide screens (DESIGN.md §7): ink, like the phone bar's, a pressed tint and a hit
 * area of 44 px. Toward a parent: it pops back to it when that is the previous page.
 */
export function BackLink({ crumb, className }: { crumb: Crumb; className?: string }) {
  return (
    <AppLink
      href={crumb.href}
      onNavigate={crumb.onNavigate}
      back
      aria-label={`返回${crumb.label}`}
      className={cn(
        "group -ml-2 inline-flex min-h-9 max-w-full min-w-0 items-center gap-0.5 rounded-full pr-2.5 pl-1 text-[15px] text-link transition-colors select-none hover:bg-muted active:bg-muted focus-inset focus-visible:bg-muted",
        className,
      )}
    >
      <ChevronLeft
        className="size-5 shrink-0 transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none"
        aria-hidden
      />
      <span className="truncate">{crumb.label}</span>
    </AppLink>
  );
}
