import { m, useReducedMotion } from "motion/react";
import { badgeText } from "@/features/announcements/meta";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { activeChild, holds, type NavGroup, type NavNode } from "../navigation";
import type { RoutePath } from "../routes";

/** Unread counts per entry (公告), shown at the entry's end. */
export type NavBadges = Partial<Record<string, number>>;

/** A small count pill at an entry's end; nothing at zero. */
export function NavBadge({ count, active }: { count: number | undefined; active?: boolean }) {
  const text = badgeText(count);
  if (!text) return null;
  return (
    <span
      className={cn(
        "relative ml-auto grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full px-1 text-[11px] leading-none font-semibold tabular-nums",
        active ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
      )}
    >
      {text}
      <span className="sr-only"> 則未讀</span>
    </span>
  );
}

/** A product entry; the active one shows its children (one level) under it. */
function NavEntry({
  node,
  route,
  pathname,
  onNavigate,
  badge,
}: {
  node: NavNode;
  route: RoutePath;
  pathname: string;
  onNavigate: (href: string) => void;
  badge?: number | undefined;
}) {
  const reduced = useReducedMotion();
  const Icon = node.icon;
  const active = holds(node, route);
  const children = active && node.children && !node.ownNav ? node.children : [];
  const current = children.length ? activeChild(node, pathname) : undefined;
  return (
    <li>
      <AppLink
        href={node.path}
        onNavigate={() => onNavigate(node.path)}
        aria-current={active && !children.length ? "page" : active ? "true" : undefined}
        className={cn(
          "relative flex h-9 items-center gap-3 rounded-full px-3 text-[13.5px] transition-colors",
          active
            ? "font-semibold text-primary-foreground"
            : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-foreground",
        )}
      >
        {active && (
          <m.span
            layoutId="sidebar-active"
            className="absolute inset-0 rounded-full bg-primary"
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40 }}
          />
        )}
        <Icon className="relative size-4 shrink-0" aria-hidden />
        <span className="relative truncate">{node.label}</span>
        <NavBadge count={badge} active={active} />
      </AppLink>
      {children.length > 0 && (
        <ul className="mt-0.5 mb-1 grid gap-px pl-[30px]" aria-label={`${node.label} 頁面`}>
          {children.map((child) => {
            const on = child === current;
            return (
              <li key={child.href}>
                <AppLink
                  href={child.href}
                  onNavigate={() => onNavigate(child.href)}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "relative flex h-8 items-center rounded-full px-3 text-[13px] transition-colors",
                    on
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-1/2 left-0 h-4 w-0.5 -translate-y-1/2 rounded-full",
                      on ? "bg-primary" : "bg-transparent",
                    )}
                  />
                  <span className="truncate">{child.label}</span>
                </AppLink>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export function SidebarNav({
  groups,
  route,
  pathname,
  onNavigate,
  badges = {},
}: {
  groups: NavGroup[];
  route: RoutePath;
  pathname: string;
  onNavigate: (href: string) => void;
  badges?: NavBadges;
}) {
  return (
    <>
      {groups.map((group, index) => (
        <div key={group.title ?? index} className="mt-5 first:mt-1">
          {group.title && (
            <p className="mb-1 px-3 text-[11px] font-medium tracking-wider text-muted-foreground">
              {group.title}
            </p>
          )}
          <ul className="grid gap-0.5">
            {group.items.map((node) => (
              <NavEntry
                key={node.path}
                node={node}
                route={route}
                pathname={pathname}
                onNavigate={onNavigate}
                badge={badges[node.path]}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
