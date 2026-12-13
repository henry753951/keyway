import { Search } from "lucide-react";
import { MoreSheet as SharedMoreSheet, TabBar } from "@/ui/tab-bar";
import { cn } from "@/ui/lib/utils";
import { type ConsoleContext, type NavGroup, type NavNode } from "../navigation";
import type { RoutePath } from "../routes";
import { moreGroups, tabHolds, tabPriority, toTabItem } from "../tab-bar";
import { ContextSwitcher } from "./context-switcher";
import { NavBadge, type NavBadges } from "./sidebar-nav";

/** Phones: the person's four tabs (tab-bar.ts), then 「更多」 for the rest of the context. */
export function MobileTabBar({
  hidden,
  tabs,
  others,
  route,
  onNavigate,
  onMore,
  onEdit,
  badges = {},
}: {
  hidden?: boolean;
  tabs: NavNode[];
  /** The pages under 更多, for its unread dot. */
  others: NavNode[];
  route: RoutePath;
  onNavigate: (href: string) => void;
  onMore: () => void;
  onEdit: () => void;
  badges?: NavBadges;
}) {
  return (
    <TabBar
      hidden={hidden}
      tabs={tabs.map(toTabItem)}
      current={tabs.find((node) => tabHolds(node, route))?.path}
      others={others.map((node) => node.path)}
      onNavigate={onNavigate}
      onMore={onMore}
      onEdit={onEdit}
      badges={badges}
    />
  );
}

/**
 * 「更多」: the context switch (admins), search, and the pages that are not in the tab bar, as
 * inset groups of rows. 編輯 changes the tab bar (stored on the account).
 */
export function MoreSheet({
  open,
  onOpenChange,
  editing,
  onEditingChange,
  context,
  isAdmin,
  groups,
  tabs,
  onSaveTabs,
  onNavigate,
  onSwitch,
  onSearch,
  badges = {},
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  context: ConsoleContext;
  isAdmin: boolean;
  groups: NavGroup[];
  tabs: NavNode[];
  /** The four tabs in order; an empty list for the default order. */
  onSaveTabs: (paths: string[]) => void;
  onNavigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSearch: () => void;
  badges?: NavBadges;
}) {
  const close = (then: () => void) => () => {
    onOpenChange(false);
    then();
  };
  return (
    <SharedMoreSheet
      open={open}
      onOpenChange={onOpenChange}
      editing={editing}
      onEditingChange={onEditingChange}
      tabs={tabs.map(toTabItem)}
      priority={tabPriority[context]}
      available={groups.flatMap((group) => group.items).map(toTabItem)}
      groups={moreGroups(context, groups, tabs).map((group) => ({
        title: group.title,
        items: group.items.map(toTabItem),
      }))}
      onSave={onSaveTabs}
      onNavigate={onNavigate}
      badges={badges}
      badge={(count) => <NavBadge count={count} />}
      top={
        <>
          {isAdmin && (
            <ContextSwitcher
              context={context}
              onSwitch={(to) => close(() => onSwitch(to))()}
              className="min-w-0 flex-1 bg-card"
            />
          )}
          <button
            type="button"
            onClick={close(onSearch)}
            className={cn(
              "flex h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm text-muted-foreground",
              isAdmin ? "shrink-0" : "min-w-0 flex-1",
            )}
          >
            <Search className="size-4" aria-hidden />
            搜尋
          </button>
        </>
      }
    />
  );
}
