import { Ellipsis, X } from "lucide-react";
import { useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "./lib/utils.js";
import { Row, Section } from "./list.js";
import { AppLink } from "./navigation/link.js";
import { NavButton } from "./page-layout.js";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "./sheet.js";
import { TabBarEditor } from "./tab-bar-editor.js";
import { pickTabs, tabsToSave, type TabItem } from "./tab-model.js";

export { TAB_COUNT, moveItem, pickTabs, tabsToSave, type TabItem } from "./tab-model.js";

/** Unread counts per tab or page ID; a tab shows a dot, a row a count. */
export type TabBadges = Partial<Record<string, number>>;

const tabClass =
  "flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground transition-opacity active:opacity-60 aria-[current=page]:font-semibold aria-[current=page]:text-primary";

/** How long 更多 is held before it opens 編輯分頁列. */
const LONG_PRESS_MS = 500;

/**
 * The phone tab bar (DESIGN.md §7, below 1024 px): the person's four tabs, then 「更多」. Holding
 * 「更多」 opens 編輯分頁列. Render it with the person's own choice from the first frame (the
 * app reads it with the session), never a default that then jumps.
 */
export function TabBar({
  tabs,
  current,
  others = [],
  onNavigate,
  onMore,
  onEdit,
  badges = {},
  hidden,
  anchor,
  className,
}: {
  tabs: readonly TabItem[];
  /** The selected tab's ID; none selects 「更多」. */
  current: string | undefined;
  /** The page IDs under 更多, for its unread dot. */
  others?: readonly string[];
  onNavigate: (href: string) => void;
  onMore: () => void;
  /** Holding 更多: straight to 編輯分頁列. */
  onEdit: () => void;
  badges?: TabBadges;
  /** A ceremony covers the screen: the bar stays in place but is inert underneath it. */
  hidden?: boolean;
  /** A `data-tour` anchor per tab. */
  anchor?: (id: string) => string;
  className?: string;
}) {
  const moreUnread = others.some((id) => (badges[id] ?? 0) > 0);
  const hold = useLongPress(onEdit);
  return (
    <nav
      aria-label="快速導覽"
      inert={hidden}
      aria-hidden={hidden || undefined}
      className={cn(
        "relative z-30 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden",
        className,
      )}
    >
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <li key={tab.id} className="min-w-0 flex-1">
              {tab.external ? (
                <a
                  href={tab.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-tour={anchor?.(tab.id)}
                  className={tabClass}
                >
                  <span className="relative">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="max-w-full truncate px-1">{tab.label}</span>
                  <span className="sr-only">（在新分頁開啟）</span>
                </a>
              ) : (
                <AppLink
                  href={tab.href}
                  onNavigate={() => onNavigate(tab.href)}
                  aria-current={tab.id === current ? "page" : undefined}
                  data-tour={anchor?.(tab.id)}
                  className={tabClass}
                >
                  <span className="relative">
                    <Icon className="size-5" aria-hidden />
                    <TabDot on={(badges[tab.id] ?? 0) > 0} />
                  </span>
                  <span className="max-w-full truncate px-1">{tab.label}</span>
                </AppLink>
              )}
            </li>
          );
        })}
        <li className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              if (!hold.fired()) onMore();
            }}
            {...hold.handlers}
            aria-haspopup="dialog"
            aria-current={current === undefined ? "page" : undefined}
            data-tour="nav-more"
            // Held, it edits the bar: no iOS callout or text selection on the way.
            className={cn(tabClass, "select-none [-webkit-touch-callout:none]")}
          >
            <span className="relative">
              <Ellipsis className="size-5" aria-hidden />
              <TabDot on={moreUnread} />
            </span>
            更多
            {moreUnread && <span className="sr-only">，有未讀</span>}
          </button>
        </li>
      </ul>
    </nav>
  );
}

function TabDot({ on }: { on: boolean }) {
  if (!on) return null;
  return <span aria-hidden className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary" />;
}

/**
 * Press and hold with pointer events and a timer (any pointer; the element is a button, never a
 * link, so iOS shows no link preview). `fired` tells the click that follows to do nothing.
 */
export function useLongPress(onHold: () => void, delay = LONG_PRESS_MS) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    origin.current = null;
  };
  return {
    fired: () => {
      const value = held.current;
      held.current = false;
      return value;
    },
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        held.current = false;
        origin.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => {
          held.current = true;
          origin.current = null;
          onHold();
        }, delay);
      },
      onPointerMove: (event: PointerEvent) => {
        const from = origin.current;
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (event: MouseEvent) => event.preventDefault(),
    },
  };
}

/** A group of pages under 更多 (the sidebar's groups, without the pages in the bar). */
export type MoreGroup = { title?: string; items: readonly TabItem[] };

/**
 * 「更多」: a sheet of inset groups (any number of pages reads evenly), with `top` above them
 * (a context switch, search). 編輯 changes the tab bar: the tabs with ⊖ and a ≡ handle, the
 * other pages with ⊕, and 回復預設順序. 完成 saves; fewer than four fill up from `priority`.
 */
export function MoreSheet({
  open,
  onOpenChange,
  editing,
  onEditingChange,
  tabs,
  priority,
  available,
  groups,
  onSave,
  onNavigate,
  top,
  badges = {},
  badge,
  anchor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** The bar as it is. */
  tabs: readonly TabItem[];
  /** Every ID that may be a tab, the default order first. */
  priority: readonly string[];
  /** The pages this person can open now. */
  available: readonly TabItem[];
  /** The pages to list, by group (the tabs are left out here). */
  groups: readonly MoreGroup[];
  /** The tab IDs in order; an empty list for the default order. */
  onSave: (ids: string[]) => void;
  onNavigate: (href: string) => void;
  /** Above the groups (a context switch, search). */
  top?: ReactNode;
  badges?: TabBadges;
  /** How a row shows its unread count. */
  badge?: (count: number | undefined) => ReactNode;
  /** A `data-tour` anchor per row. */
  anchor?: (id: string) => string;
}) {
  // Editing starts from the bar as it is (from 編輯, or by holding 更多).
  const [draft, setDraft] = useState<readonly TabItem[]>(tabs);
  const [wasEditing, setWasEditing] = useState(editing);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) setDraft(tabs);
  }
  const defaults = pickTabs(undefined, priority, available);
  const done = () => {
    const final = pickTabs(
      draft.map((item) => item.id),
      priority,
      available,
    );
    const save = tabsToSave(final, tabs, defaults);
    if (save) onSave(save);
    onEditingChange(false);
  };
  // By ID: the app may build its items afresh on every render, so the same page can arrive as
  // different objects in `tabs`, `available` and `draft`.
  const isDefault =
    draft.length === defaults.length &&
    draft.every((item, index) => item.id === defaults[index]?.id);
  const draftIds = new Set(draft.map((item) => item.id));
  const tabIds = new Set(tabs.map((tab) => tab.id));

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onEditingChange(false);
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        data-tour="sheet"
        showCloseButton={false}
        className="gap-0 overflow-y-auto rounded-t-[28px] border-0 bg-background px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [--sheet-max:85dvh]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        <SheetDescription className="sr-only">
          {editing ? "選擇分頁列的四個頁面與順序" : "其他頁面"}
        </SheetDescription>
        {/* iOS sheet bar: an action at each side, the title centred. */}
        <div className="sticky -top-px z-20 -mx-4 mt-2 flex min-h-11 items-center justify-between bg-background px-4">
          {editing ? (
            <NavButton strong={false} onClick={() => onEditingChange(false)}>
              取消
            </NavButton>
          ) : (
            <NavButton strong={false} onClick={() => onEditingChange(true)} tour="tab-bar-edit">
              編輯
            </NavButton>
          )}
          <SheetTitle className="pointer-events-none absolute inset-x-20 truncate text-center text-[17px] font-semibold">
            {editing ? "編輯分頁列" : "更多"}
          </SheetTitle>
          {editing ? (
            <NavButton onClick={done}>完成</NavButton>
          ) : (
            <SheetClose
              aria-label="關閉"
              data-tour="sheet-close"
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-inset"
            >
              <span className="grid size-9 place-items-center rounded-full bg-muted">
                <X className="size-4" aria-hidden />
              </span>
            </SheetClose>
          )}
        </div>
        <div className="mt-3">
          {editing ? (
            <TabBarEditor
              tabs={[...draft]}
              others={available.filter(
                (item) => !draftIds.has(item.id) && priority.includes(item.id),
              )}
              onChange={setDraft}
              onReset={isDefault ? undefined : () => setDraft(defaults)}
            />
          ) : (
            <>
              {top && <div className="mb-6 flex items-center gap-2">{top}</div>}
              {groups.map((group, index) => {
                const items = group.items.filter((item) => !tabIds.has(item.id));
                if (items.length === 0) return null;
                return (
                  <Section
                    key={group.title ?? index}
                    caption={group.title}
                    label={group.title ? undefined : "主要"}
                    tour={group.title ? `sheet-group-${index}` : undefined}
                  >
                    {items.map((item) => (
                      <Row
                        key={item.id}
                        icon={item.icon}
                        label={item.title ?? item.label}
                        href={item.href}
                        external={item.external}
                        onNavigate={() => {
                          onOpenChange(false);
                          onNavigate(item.href);
                        }}
                        trailing={badge?.(badges[item.id])}
                        tour={anchor?.(item.id)}
                      />
                    ))}
                  </Section>
                );
              })}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
