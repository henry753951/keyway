import { Ellipsis, Pencil, Search, X } from "lucide-react";
import { useState } from "react";
import { InsetGroup, Row } from "@/components/inset-group";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import type { TabBarUpdate } from "@/api/contract";
import { useLongPress } from "@/lib/long-press";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { holds, type ConsoleContext, type NavGroup, type NavNode } from "../navigation";
import type { RoutePath } from "../routes";
import { eligibleTabs, tabBarUpdate, tabHolds, tabNodes } from "../tab-bar";
import { ContextSwitcher } from "./context-switcher";
import { NavBadge, type NavBadges } from "./sidebar-nav";
import { TabBarEditor } from "./tab-bar-editor";

const tabClass =
  "flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary";

/**
 * Phones: the person's four tabs for this context, then 「更多」. Holding 「更多」 edits the bar
 * (the same as 更多 › 編輯). `chosen` is the saved choice; empty means the default order.
 */
export function MobileTabBar({
  hidden,
  context,
  groups,
  chosen,
  route,
  onNavigate,
  onMore,
  badges = {},
}: {
  /** A ceremony covers the screen: the bar stays in place but is inert underneath it. */
  hidden?: boolean;
  context: ConsoleContext;
  groups: NavGroup[];
  chosen?: readonly string[];
  route: RoutePath;
  onNavigate: (href: string) => void;
  /** `editing` is true when 更多 was held. */
  onMore: (editing: boolean) => void;
  badges?: NavBadges;
}) {
  const nodes = groups.flatMap((group) => group.items);
  const tabs = tabNodes(context, chosen, nodes);
  const inTabs = tabs.some((node) => tabHolds(node, route));
  // Something unread behind 更多 (公告) puts a dot on it.
  const moreUnread = nodes.some((node) => !tabs.includes(node) && (badges[node.path] ?? 0) > 0);
  const hold = useLongPress(() => onMore(true));
  return (
    <nav
      aria-label="快速導覽"
      inert={hidden}
      aria-hidden={hidden || undefined}
      className="relative z-30 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((node) => {
          const Icon = node.icon;
          const current = tabHolds(node, route);
          return (
            <li key={node.path} className="flex-1">
              <AppLink
                href={node.path}
                onNavigate={() => onNavigate(node.path)}
                aria-current={current ? "page" : undefined}
                className={tabClass}
              >
                <Icon className="size-5" aria-hidden />
                {node.short}
              </AppLink>
            </li>
          );
        })}
        <li className="flex-1">
          <button
            type="button"
            {...hold}
            onClick={() => onMore(false)}
            aria-haspopup="dialog"
            aria-current={inTabs ? undefined : "page"}
            className={cn(tabClass, "select-none [-webkit-touch-callout:none]")}
          >
            <span className="relative">
              <Ellipsis className="size-5" aria-hidden />
              {moreUnread && (
                <span
                  aria-hidden
                  className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary"
                />
              )}
            </span>
            更多
            {moreUnread && <span className="sr-only">，有未讀</span>}
          </button>
        </li>
      </ul>
    </nav>
  );
}

/**
 * 「更多」: the pages that are not in the bar, as inset groups; 「編輯分頁列」 changes the bar.
 * The context switch (admins) and search sit in the first row.
 */
export function MoreSheet({
  open,
  onOpenChange,
  context,
  isAdmin,
  groups,
  chosen,
  route,
  editing,
  onEditingChange,
  onSave,
  onNavigate,
  onSwitch,
  onSearch,
  badges = {},
}: {
  badges?: NavBadges;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: ConsoleContext;
  isAdmin: boolean;
  groups: NavGroup[];
  chosen?: readonly string[];
  route: RoutePath;
  /** The sheet shows the bar editor instead of the list. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** Stores the bar; resolves false when it did not save (the editor stays open). */
  onSave: (update: TabBarUpdate) => Promise<boolean>;
  onNavigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSearch: () => void;
}) {
  const nodes = groups.flatMap((group) => group.items);
  const tabs = tabNodes(context, chosen, nodes);
  // The editor's draft, by path; until something is changed it is the bar as it is.
  const [draft, setDraft] = useState<string[] | null>(null);
  const shown: NavNode[] = (draft ?? tabs.map((node) => node.path)).flatMap((path) => {
    const node = nodes.find((item) => item.path === path);
    return node ? [node] : [];
  });
  const others = eligibleTabs(context, nodes).filter((node) => !shown.includes(node));
  const rest = groups
    .map((group) => ({ ...group, items: group.items.filter((node) => !tabs.includes(node)) }))
    .filter((group) => group.items.length > 0);

  const leaveEditing = () => {
    setDraft(null);
    onEditingChange(false);
  };
  const close = (next: boolean) => {
    if (!next) leaveEditing();
    onOpenChange(next);
  };
  async function done() {
    const update = tabBarUpdate(
      context,
      tabNodes(
        context,
        shown.map((node) => node.path),
        nodes,
      ),
      nodes,
    );
    if (await onSave(update)) leaveEditing();
  }

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="gap-0 overflow-y-auto rounded-t-[28px] border-0 px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [--sheet-max:85dvh]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        <SheetTitle className="sr-only">{editing ? "編輯分頁列" : "更多頁面"}</SheetTitle>
        <SheetDescription className="sr-only">
          {editing ? "選擇手機底部的四個分頁" : "這個工作區的其他頁面"}
        </SheetDescription>
        {editing ? (
          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={leaveEditing}
              className="flex h-10 items-center rounded-full px-3 text-[15px] text-primary hover:bg-muted"
            >
              取消
            </button>
            <p className="text-[17px] font-semibold">編輯分頁列</p>
            <button
              type="button"
              onClick={() => void done()}
              className="flex h-10 items-center rounded-full px-3 text-[15px] font-semibold text-primary hover:bg-muted"
            >
              完成
            </button>
          </div>
        ) : (
          /* One row of equal-height controls: switcher, search, then close in the same muted style. */
          <div className="mt-4 flex items-center gap-2">
            {isAdmin && (
              <ContextSwitcher
                context={context}
                onSwitch={(to) => {
                  close(false);
                  onSwitch(to);
                }}
                className="min-w-0 flex-1 bg-muted/70"
              />
            )}
            <button
              type="button"
              onClick={() => {
                close(false);
                onSearch();
              }}
              className={cn(
                "flex h-10 items-center gap-2 rounded-xl bg-muted/70 px-3 text-sm text-muted-foreground",
                isAdmin ? "shrink-0" : "min-w-0 flex-1",
              )}
            >
              <Search className="size-4" aria-hidden />
              搜尋
            </button>
            <SheetClose
              aria-label="關閉"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </SheetClose>
          </div>
        )}

        {editing ? (
          <div className="mt-5">
            <TabBarEditor
              tabs={shown}
              others={others}
              onChange={(next) => setDraft(next.map((node) => node.path))}
              onReset={() => setDraft(tabNodes(context, [], nodes).map((node) => node.path))}
            />
          </div>
        ) : (
          <div className="mt-5">
            <InsetGroup label="分頁列">
              <Row
                icon={Pencil}
                label="編輯分頁列"
                action
                onClick={() => {
                  setDraft(null);
                  onEditingChange(true);
                }}
              />
            </InsetGroup>
            {rest.map((group, index) => (
              <InsetGroup key={group.title ?? index} caption={group.title ?? "主要"}>
                {group.items.map((node) => (
                  <Row
                    key={node.path}
                    icon={node.icon}
                    label={node.label}
                    href={node.path}
                    selected={holds(node, route)}
                    onNavigate={() => {
                      close(false);
                      onNavigate(node.path);
                    }}
                    trailing={<NavBadge count={badges[node.path]} />}
                  />
                ))}
              </InsetGroup>
            ))}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
