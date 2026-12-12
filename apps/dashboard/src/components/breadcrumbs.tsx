import { ChevronLeft, ChevronRight } from "lucide-react";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";

export type Crumb = {
  label: string;
  href: string;
  /** Navigate with the section's own router instead of the app's (nested pages). */
  onNavigate?: () => void;
};

/**
 * Where a page sits: 管理主控台 › 應用路由 › notebook › 存取. Every crumb but the last is a
 * link; the last is the page itself. On phones only the parent shows, as a back link. Ceremony
 * screens don't use it (they have their own explicit exits).
 */
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  if (items.length < 2) return null;
  const parent = items[items.length - 2]!;
  return (
    <nav aria-label="頁面位置" className={cn("mb-2 min-h-7 text-[13px]", className)}>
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
      <ol className="hidden flex-wrap items-center gap-x-1 gap-y-0.5 sm:flex">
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
    </nav>
  );
}
