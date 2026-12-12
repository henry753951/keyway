import { LogOut, Search, Shield, ShieldCheck, UserRound } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { Me } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { useNavBarState } from "@/components/nav-bar-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/features/notifications/notification-bell";
import { AppLink, type Navigate } from "@/lib/navigate";
import { parentOf } from "@/lib/navigation/parent";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { ScrollIndicator } from "@/components/scroll-indicator";
import { cn } from "@/lib/utils";
import { useFocusLayoutState } from "../focus-layout";
import {
  contextHome,
  contextLabel,
  fallbackParent,
  navTree,
  type ConsoleContext,
  type NavGroup,
} from "../navigation";
import type { RoutePath } from "../routes";
import { BrandLockup } from "./brand-mark";
import { ContextSwitcher } from "./context-switcher";
import { MobileTabBar, MoreSheet } from "./mobile-nav";
import { PhoneNavBar } from "./phone-nav-bar";
import { SidebarNav } from "./sidebar-nav";
import { useAnnouncementUnread } from "@/features/announcements/use-unread";
import { useTabBar } from "../use-tab-bar";

function AccountMenu({
  me,
  context,
  navigate,
  onSwitch,
  onSignOut,
  signingOut,
  compact,
}: {
  me: Me;
  context: ConsoleContext;
  navigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSignOut: () => void;
  signingOut: boolean;
  compact?: boolean;
}) {
  const isAdmin = me.roles.includes("admin");
  const other: ConsoleContext = context === "console" ? "workspace" : "console";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`帳號選單：${me.displayName}`}
        className={cn(
          "flex items-center gap-2.5 rounded-xl text-left transition-colors hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
          compact ? "size-10 justify-center rounded-full" : "w-full p-2",
        )}
      >
        <InitialAvatar name={me.displayName} className={compact ? "size-8 text-xs" : "size-9"} />
        {!compact && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[13px] font-medium">{me.displayName}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{me.email}</span>
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={compact ? "bottom" : "top"}
        align="end"
        sideOffset={8}
        className="w-60"
      >
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-medium">{me.displayName}</span>
          <span className="block truncate text-xs text-muted-foreground">@{me.username}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/account")}>
          <UserRound />
          個人資料
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/security")}>
          <Shield />
          帳號安全
        </DropdownMenuItem>
        {isAdmin && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onSwitch(other)}>
              {other === "console" ? <ShieldCheck /> : <UserRound />}
              切換到{contextLabel[other]}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={signingOut} onSelect={onSignOut}>
          <LogOut />
          {signingOut ? "登出中…" : "登出"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A product's tab-bar name, for the phone's back link. */
function shortLabel(groups: NavGroup[], href: string): string | undefined {
  const nodes = groups.flatMap((group) => group.items);
  const node = nodes.find((item) => item.path === href);
  if (!node || node.short === node.label) return undefined;
  // 我的應用's 「應用」 would read as the launcher: keep the full name then.
  return nodes.some((other) => other !== node && other.label === node.short)
    ? undefined
    : node.short;
}

/** ⌘K on Macs, Ctrl K elsewhere. */
const shortcutLabel =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

/**
 * Signed-in frame: a sidebar with the context switcher and the
 * context's tree on wide screens; on phones a top bar, a bottom tab bar and 「更多」. The
 * console shows a thin accent bar and its name, so the mode is never in doubt.
 */
export function AppShell({
  me,
  route,
  pathname,
  context,
  trail,
  navigate,
  onSwitchContext,
  onOpenPalette,
  onSignOut,
  signingOut,
  children,
}: {
  me: Me;
  route: RoutePath;
  /** The full path, for the active child entry. */
  pathname: string;
  context: ConsoleContext;
  /** The shell-level breadcrumbs of the page; phones show its parent in the top bar. */
  trail: Crumb[];
  navigate: Navigate;
  onSwitchContext: (to: ConsoleContext) => void;
  onOpenPalette: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  children: ReactNode;
}) {
  const isAdmin = me.roles.includes("admin");
  const groups = navTree(context, { roles: me.roles });
  const announcements = useAnnouncementUnread(!me.recoveryRequired);
  const badges = { "/announcements": announcements };
  // A confirmation or binding step (ceremony) fills the screen: no bars, no sidebar.
  const [focus, withFocus] = useFocusLayoutState();
  const bar = useNavBarState();
  // The page header's parent, else the shell's trail, else the navigation's (docs/UI-PATTERNS §5a).
  const back: Crumb | undefined =
    bar.back ?? parentOf(trail) ?? fallbackParent(groups, route, pathname);
  const [moreOpen, setMoreOpen] = useState(false);
  // 更多 opened by holding it goes straight to the bar's editor.
  const [moreEditing, setMoreEditing] = useState(false);
  const tabBar = useTabBar(me);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inConsole = context === "console";
  const home = contextHome[context];
  const accountMenu = (compact?: boolean) => (
    <AccountMenu
      me={me}
      context={context}
      navigate={navigate}
      onSwitch={onSwitchContext}
      onSignOut={onSignOut}
      signingOut={signingOut}
      compact={compact}
    />
  );
  return withFocus(
    <div
      data-focus-layout={focus || undefined}
      data-context={context}
      className={cn(
        "relative flex h-dvh flex-col overflow-hidden",
        "lg:grid lg:grid-cols-[256px_minmax(0,1fr)]",
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-marker focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
      >
        跳到主要內容
      </a>
      {/* The console's mode cue: a thin bar along the top edge (with the label in the nav). */}
      {inConsole && !focus && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-40 h-[3px] bg-marker"
        />
      )}

      <aside
        aria-label="入口導覽"
        inert={focus}
        aria-hidden={focus || undefined}
        className="hidden h-dvh flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex"
      >
        <div className="flex h-16 items-center justify-between gap-2 pr-2.5 pl-4">
          <AppLink href={home} onNavigate={() => navigate(home)} className="rounded-md">
            <BrandLockup />
          </AppLink>
          <NotificationBell
            onOpen={() => navigate("/notifications")}
            current={route === "/notifications"}
          />
        </div>
        <div className="grid gap-1 px-3 pb-2">
          {isAdmin ? <ContextSwitcher context={context} onSwitch={onSwitchContext} /> : null}
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex h-10 items-center gap-2.5 rounded-xl px-3 text-[13.5px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 text-left">搜尋</span>
            <kbd className="rounded-md bg-background/70 px-1.5 font-sans text-[11px]">
              {shortcutLabel}
            </kbd>
          </button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="主要導覽">
          <SidebarNav
            groups={groups}
            route={route}
            pathname={pathname}
            onNavigate={navigate}
            badges={badges}
          />
        </nav>
        <div className="border-t border-sidebar-border p-3">{accountMenu()}</div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-dvh">
        {/* iOS 26 blurs plain content at the top edge of an installed app; a sticky bar there is
            treated as the app's own toolbar instead (as on the website workspace). The inset
            padding covers layouts that run under the status bar. */}
        <PhoneNavBar
          inert={focus}
          aria-hidden={focus || undefined}
          className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border bg-background px-4 pt-[env(safe-area-inset-top)] lg:hidden"
          back={back}
          shortLabel={back ? shortLabel(groups, back.href) : undefined}
          onBack={() => back && navigate(back.href, { back: true })}
          title={bar.title}
          collapsed={bar.collapsed}
          docked={bar.docked}
          leading={bar.docked && bar.leading}
          brand={
            <AppLink href={home} onNavigate={() => navigate(home)} className="rounded-md">
              <BrandLockup />
              <span className="sr-only">，回到{contextLabel[context]}</span>
            </AppLink>
          }
          trailing={
            <>
              {inConsole && (
                <span
                  className={cn(
                    "shrink-0 rounded-full bg-marker px-2.5 py-1 text-[11.5px] font-semibold transition-opacity duration-200 motion-reduce:transition-none",
                    // The accent bar on the top edge keeps the mode in view under a title.
                    bar.collapsed && bar.title && "opacity-0",
                  )}
                >
                  管理主控台
                </span>
              )}
              <NotificationBell
                onOpen={() => navigate("/notifications")}
                current={route === "/notifications"}
              />
              {accountMenu(true)}
            </>
          }
        />
        {/* The only scroll container: bars stay put, and fitting pages do not scroll at all. The
            indicator sits over its box, between the pinned bars (components/scroll-indicator). */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            id={SCROLL_ROOT_ID}
            ref={scrollRef}
            // --sticky-top: where sticky tab rows and filter bars pin (under the wide-screen
            // compact title bar; phones and tablets have the shell's own bar outside this area).
            className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [--sticky-top:0px] lg:[--sticky-top:3rem]"
          >
            <main
              id="main-content"
              tabIndex={-1}
              className="mx-auto w-full max-w-6xl px-4 pt-5 pb-6 outline-none sm:px-6 lg:px-10 lg:py-9"
            >
              {children}
            </main>
          </div>
          <ScrollIndicator target={scrollRef} />
        </div>
      </div>

      <MobileTabBar
        hidden={focus}
        context={context}
        groups={groups}
        chosen={tabBar.bar[context]}
        route={route}
        onNavigate={navigate}
        onMore={(editing) => {
          setMoreEditing(editing);
          setMoreOpen(true);
        }}
        badges={badges}
      />
      <MoreSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        context={context}
        isAdmin={isAdmin}
        groups={groups}
        chosen={tabBar.bar[context]}
        editing={moreEditing}
        onEditingChange={setMoreEditing}
        onSave={(update) => tabBar.save(update)}
        route={route}
        onNavigate={navigate}
        onSwitch={onSwitchContext}
        onSearch={onOpenPalette}
        badges={badges}
      />
    </div>,
  );
}
