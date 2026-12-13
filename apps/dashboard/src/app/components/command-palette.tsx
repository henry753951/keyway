import { openExternalApp } from "@/lib/app-launch";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- the ARIA combobox pattern: a div listbox of div options, which <select>/<datalist> cannot style or group */
import {
  AppWindow,
  ArrowUpRight,
  CornerDownLeft,
  FileText,
  Network,
  Search,
  UserRound,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { getApps } from "@/api/client";
import type { Me } from "@/api/contract";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { loadAppRoutes } from "@/features/app-routes/client";
import { userList } from "@/features/users/lib/user-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/utils";
import { contextLabel, navTree, pagesOf, type ConsoleContext } from "../navigation";
import { groupOrder, searchPalette, type PaletteGroup, type PaletteItem } from "../palette";
import { canUseServices } from "../routes";

const groupIcon: Record<PaletteGroup, LucideIcon> = {
  動作: Zap,
  頁面: FileText,
  應用: AppWindow,
  自架服務: Network,
  成員: UserRound,
};

/** Admin-only reads, mounted only in the console so members never request them. */
function useConsoleItems(): PaletteItem[] {
  const users = useCursorList(userList(""));
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  return [
    ...users.items.map((user) => ({
      id: `user-${user.id}`,
      group: "成員" as const,
      label: user.displayName,
      hint: `@${user.username} · ${user.email}`,
      href: `/admin/users/u/${user.id}`,
    })),
    ...(routes.status === "ready" ? routes.value.routes : []).map((route) => ({
      id: `route-${route.id}`,
      group: "自架服務" as const,
      label: route.name,
      hint: route.hostname,
      href: `/admin/routes/a/${route.applicationId}`,
    })),
  ];
}

type BodyProps = { me: Me; context: ConsoleContext; onPick: (item: PaletteItem) => void };

function ConsoleBody(props: BodyProps) {
  return <PaletteBody {...props} extra={useConsoleItems()} />;
}

/**
 * ⌘K / Ctrl K, or the sidebar's 搜尋: pages of the current context, the person's apps, and
 * in the console members and routes; plus actions such as 新增路由. Reads only
 * what the pages already cache (or one cheap list). Radix Dialog traps focus and closes on Esc.
 */
export function CommandPalette({
  open,
  onOpenChange,
  me,
  context,
  navigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: Me;
  context: ConsoleContext;
  navigate: (href: string) => void;
}) {
  // Opened by ⌘K there is no trigger: focus goes back to where it was.
  const returnFocus = useRef<Element | null>(null);
  const pick = (item: PaletteItem) => {
    // The destination takes focus (the page's main), not the element left behind.
    returnFocus.current = null;
    onOpenChange(false);
    if (item.external) openExternalApp(item.href);
    else navigate(item.href);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={() => {
          returnFocus.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocus.current;
          if (target instanceof HTMLElement && target !== document.body && target.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
        className="top-[12vh] max-h-[76dvh] translate-y-0 gap-0 overflow-hidden rounded-2xl border-0 p-0 shadow-[var(--shadow-float)] sm:max-w-xl"
      >
        <DialogTitle className="sr-only">搜尋</DialogTitle>
        <DialogDescription className="sr-only">
          搜尋{contextLabel[context]}的頁面與應用，或執行動作。上下鍵選擇，Enter 開啟，Esc 關閉。
        </DialogDescription>
        {open &&
          (context === "console" && me.roles.includes("admin") ? (
            <ConsoleBody me={me} context={context} onPick={pick} />
          ) : (
            <PaletteBody me={me} context={context} onPick={pick} extra={none} />
          ))}
      </DialogContent>
    </Dialog>
  );
}

const none: PaletteItem[] = [];

function PaletteBody({ me, context, onPick, extra }: BodyProps & { extra: PaletteItem[] }) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const services = canUseServices(me.roles);
  const admin = me.roles.includes("admin");
  const inConsole = context === "console" && admin;
  const [apps] = useResource(getApps, ["apps"]);

  const items = useMemo<PaletteItem[]>(() => {
    const routesBase = inConsole ? "/admin/routes" : "/services/routes";
    const actions: PaletteItem[] = [
      ...(services
        ? [
            {
              id: "new-route",
              group: "動作" as const,
              label: "新增自架服務",
              href: `${routesBase}/new`,
              keywords: "route new",
            },
          ]
        : []),
      ...(services && !inConsole
        ? [
            {
              id: "new-app",
              group: "動作" as const,
              label: "新增應用",
              href: "/services/apps/new",
              keywords: "app sso bookmark",
            },
          ]
        : []),
      ...(inConsole
        ? [
            {
              id: "new-user",
              group: "動作" as const,
              label: "新增帳號",
              href: "/admin/users/new",
              keywords: "user member",
            },
          ]
        : []),
      {
        id: "new-passkey",
        group: "動作",
        label: "新增 Passkey",
        href: "/security/passkeys",
        keywords: "passkey",
      },
    ];
    const pages = pagesOf(navTree(context, { roles: me.roles })).map((page) => ({
      id: `page-${page.href}`,
      group: "頁面" as const,
      label: page.label,
      hint: page.parent,
      href: page.href,
    }));
    const appItems = (apps.status === "ready" ? apps.value : []).map((app) => ({
      id: `app-${app.id}`,
      group: "應用" as const,
      label: app.name,
      hint: app.url,
      href: app.url,
      external: true,
    }));
    return [...actions, ...pages, ...appItems, ...extra];
  }, [apps, extra, context, inConsole, me.roles, services]);

  const results = searchPalette(items, query);
  const current = Math.min(active, Math.max(results.length - 1, 0));
  const optionId = (index: number) => `${listId}-${index}`;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current + 1) % Math.max(results.length, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current - 1 + results.length) % Math.max(results.length, 1));
    } else if (event.key === "Enter" && results[current]) {
      event.preventDefault();
      onPick(results[current]);
    }
  }
  return (
    <div className="flex min-h-0 flex-col">
      <label className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="sr-only">搜尋</span>
        <input
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the palette exists to type into
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={results.length ? optionId(current) : undefined}
          aria-autocomplete="list"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={inConsole ? "搜尋頁面、成員、路由…" : "搜尋頁面與應用…"}
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground sm:inline">
          Esc
        </kbd>
      </label>
      {results.length === 0 ? (
        <p className="px-3 py-8 text-center text-sm text-muted-foreground">
          找不到「{query.trim()}」
        </p>
      ) : (
        <div
          id={listId}
          role="listbox"
          aria-label="搜尋結果"
          className="min-h-0 overflow-y-auto p-2"
        >
          {groupOrder
            .filter((group) => results.some((item) => item.group === group))
            .map((group) => {
              const Icon = groupIcon[group];
              return (
                <div key={group} role="group" aria-label={group} className="mb-2 last:mb-0">
                  <p
                    aria-hidden
                    className="px-3 pt-1 pb-1.5 text-[11.5px] font-medium text-muted-foreground"
                  >
                    {group}
                  </p>
                  {results.map((item, index) => {
                    if (item.group !== group) return null;
                    const selected = index === current;
                    return (
                      // The input owns the keys (aria-activedescendant); a pointer picks directly.
                      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                      <div
                        key={item.id}
                        id={optionId(index)}
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected}
                        ref={(element) => {
                          if (selected) element?.scrollIntoView({ block: "nearest" });
                        }}
                        onPointerMove={() => setActive(index)}
                        onClick={() => onPick(item)}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2",
                          selected && "bg-muted",
                        )}
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14.5px]">{item.label}</span>
                          {item.hint && (
                            <span className="block truncate text-[12.5px] text-muted-foreground">
                              {item.hint}
                            </span>
                          )}
                        </span>
                        {item.external ? (
                          <ArrowUpRight
                            className="size-4 shrink-0 text-muted-foreground"
                            aria-label="新分頁"
                          />
                        ) : (
                          selected && (
                            <CornerDownLeft
                              className="size-4 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}
