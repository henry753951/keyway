import { Compass, LogOut, Search, Shield, ShieldCheck, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Me } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { pageInfo, useNavBarState } from "@/ui/nav-bar-state";
import { AppShell as SharedAppShell, topBarClass } from "@/ui/app-shell";
import { tabBarUpdate, tabNodes } from "../tab-bar";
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
import { parentOf } from "@/ui/navigation/parent";
import { cn } from "@/lib/utils";
import { useFocusLayoutState } from "@/ui/focus-layout";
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
import { PhoneNavBar } from "@/ui/phone-nav-bar";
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
  onOpenSetup,
  setupLabel,
  compact,
}: {
  me: Me;
  context: ConsoleContext;
  navigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSignOut: () => void;
  signingOut: boolean;
  onOpenSetup: () => void;
  setupLabel: string;
  compact?: boolean;
}) {
  const isAdmin = me.roles.includes("admin");
  const other: ConsoleContext = context === "console" ? "workspace" : "console";
  return (
    <>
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
          <DropdownMenuItem onSelect={onOpenSetup}>
            <Compass />
            {setupLabel}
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
    </>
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
  onOpenSetup,
  setupLabel,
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
  onOpenSetup: () => void;
  setupLabel: string;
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
  const [editingTabs, setEditingTabs] = useState(false);
  const tabBar = useTabBar(me);
  const nodes = groups.flatMap((group) => group.items);
  const tabs = tabNodes(context, tabBar.bar[context], nodes);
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
      onOpenSetup={onOpenSetup}
      setupLabel={setupLabel}
      compact={compact}
    />
  );
  return withFocus(
    <SharedAppShell
      focus={focus}
      data-context={context}
      sidebarLabel="入口導覽"
      overlay={
        // The console's mode cue: a thin bar along the top edge (with the label in the nav).
        inConsole &&
        !focus && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-40 h-[3px] bg-marker"
          />
        )
      }
      sidebar={
        <>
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
        </>
      }
      topBar={
        // iOS 26 blurs plain content at the top edge of an installed app; a sticky bar there is
        // treated as the app's own toolbar instead. The inset padding covers layouts that run
        // under the status bar.
        <PhoneNavBar
          className={topBarClass}
          back={back}
          shortLabel={back ? shortLabel(groups, back.href) : undefined}
          onBack={() => back && navigate(back.href, { back: true })}
          title={bar.title}
          collapsed={bar.collapsed}
          pinned={bar.pinned}
          info={pageInfo(bar)}
          brand={
            <AppLink href={home} onNavigate={() => navigate(home)} className="rounded-md">
              <BrandLockup />
              <span className="sr-only">，回到{contextLabel[context]}</span>
            </AppLink>
          }
          trailing={
            <>
              {inConsole && !((bar.collapsed || bar.pinned) && bar.title) && (
                <span className="shrink-0 rounded-full bg-marker px-2.5 py-1 text-[11.5px] font-semibold">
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
      }
      tabBar={
        <>
          <MobileTabBar
            tabs={tabs}
            others={nodes.filter((node) => !tabs.includes(node))}
            route={route}
            onNavigate={navigate}
            onMore={() => setMoreOpen(true)}
            onEdit={() => {
              setEditingTabs(true);
              setMoreOpen(true);
            }}
            badges={badges}
          />
          <MoreSheet
            open={moreOpen}
            onOpenChange={setMoreOpen}
            editing={editingTabs}
            onEditingChange={setEditingTabs}
            context={context}
            isAdmin={isAdmin}
            groups={groups}
            tabs={tabs}
            onSaveTabs={(paths) => void tabBar.save(tabBarUpdate(context, paths))}
            onNavigate={navigate}
            onSwitch={onSwitchContext}
            onSearch={onOpenPalette}
            badges={badges}
          />
        </>
      }
    >
      {children}
    </SharedAppShell>,
  );
}
