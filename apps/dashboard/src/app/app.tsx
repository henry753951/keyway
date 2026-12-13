import { refreshPushHere } from "@/features/notifications/push";
import { pageWidth, pageWidthClass, paneRoutes } from "./page-width";
import { PANES_QUERY } from "@/ui/navigation/breakpoints";
import { useMediaQuery } from "@/hooks/use-media-query";
import { scrollContentTo } from "@/lib/scroll-root";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ApiError, getMe, logout } from "@/api/client";
import type { Me } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { finishAuthPopup } from "@/features/auth/lib/auth-popup";
import { takeOAuthResult } from "@/features/auth/lib/oauth-result";
import { LoginPage } from "@/features/auth/pages/login-page";
import { ReauthProvider } from "@/features/account/reauth/reauth-context";
import { SignInApprovalHost } from "@/features/auth/device-approval/approval-host";
import { useGettingStarted } from "@/features/getting-started/use-getting-started";
import { useGettingStartedLauncher } from "@/features/getting-started/launcher";
import { menuLabel } from "@/features/getting-started/model";
import { openGettingStarted, selectGettingStartedAccount } from "@/features/getting-started/store";
// A verification step reached from another app; most visits never see it.
const ReauthContinuePage = lazy(() =>
  import("@/features/account/reauth/reauth-continue-page").then((module) => ({
    default: module.ReauthContinuePage,
  })),
);
// The invitation page loads only for people opening an invite link.
const InvitePage = lazy(() =>
  import("@/features/auth/pages/invite-page").then((module) => ({ default: module.InvitePage })),
);
import { setTourContext, startTour, useTourActive } from "@/features/tours";
import { tourFromSearch } from "@/features/tours/model";
// The tour's spotlight loads with the first tour.
const GettingStartedScreen = lazy(() =>
  import("@/features/getting-started/getting-started-screen").then(({ GettingStartedScreen }) => ({
    default: GettingStartedScreen,
  })),
);
const TourHost = lazy(() =>
  import("@/features/tours/tour-host").then((module) => ({ default: module.TourHost })),
);
import { useNotificationWorker } from "@/features/notifications/notification-bell";
import { errorMessage } from "@/lib/errors";
import { dashboardContinuation } from "@/lib/return-to";
import { hasNewRelease } from "@/lib/chunk-recovery";
import { queryClient, SESSION_EXPIRED } from "@/lib/query-client";
import { AppShell } from "./components/app-shell";
import { BrandMark } from "./components/brand-mark";
import { useDelayedPending } from "@/components/loading";
import { LOADING_DELAY_MS } from "@/lib/pending";
import { SsoContinue } from "./components/sso-continue";
import {
  canOpenRoute,
  currentRoute,
  LOCATION_CHANGED,
  PATH_CHANGED,
  redirectFor,
  routeLabel,
  routeOf,
  sectionOf,
  type RoutePath,
} from "./routes";
import {
  contextHome,
  contextLabel,
  contextOf,
  rememberContext,
  rememberedContext,
  switchTarget,
  trailFor,
  type ConsoleContext,
} from "./navigation";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { NavigateProvider, type NavigateOptions } from "@/ui/navigation/link";
import { setPrefetch } from "@/ui/prefetch";
import { appBack, previousIs, pushUrl, rewriteUrl } from "@/lib/navigation/history";
import { CommandPalette } from "./components/command-palette";
import { prepareRouteData } from "./route-data";
import { ViewTransition } from "@/ui/view-transition";
import { RouteBoundary, RoutePending } from "./components/route-boundary";
import {
  AppsPage,
  AccountSection,
  NasAdminPage,
  InboxPage,
  AnnouncementsPage,
  AdminTokensPage,
  SecuritySection,
  RecoveryScreen,
  GatewayDocsPage,
  UsersPage,
  CatalogPage,
  SyncPage,
  NotificationLogPage,
  StatusPage,
  RolesPage,
  SignInProtectionPage,
  AuditPage,
  ConsoleOverview,
  prepareRouteComponent,
} from "./route-components";

type Session =
  | { status: "loading" }
  | { status: "guest" }
  | { status: "ready"; me: Me }
  | { status: "error"; message: string };

// A GitHub / Discord popup's landing page reports to the app window and closes first.
finishAuthPopup();
// Read once, when the page loads after a GitHub / Discord round trip.
const oauthResult = takeOAuthResult();
let pendingOAuthNotice = oauthResult;

/** A continuation URL for the app that sent the visitor here, if it is one we trust. */
function continuation(): string | null {
  return dashboardContinuation(
    window.location,
    import.meta.env.VITE_OIDC_ISSUER_ORIGIN,
    import.meta.env.VITE_SAML_ISSUER_ORIGIN,
  );
}

/** `/reauth?returnTo=…`: 確認是你本人 for a sign-in step, then back to it. */
const reauthPath = () => window.location.pathname === "/reauth";

function Screen({
  context,
  route,
  me,
  onLogout,
  onMeChanged,
  goTo,
  navigate,
}: {
  context: ConsoleContext;
  route: RoutePath;
  me: Me;
  onLogout: () => void;
  onMeChanged: () => Promise<void>;
  goTo: (path: RoutePath) => void;
  /** Any dashboard path, including a section's own sub-pages. */
  navigate: (path: string) => void;
}) {
  if (!canOpenRoute(route, me.roles))
    return (
      <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-14 text-center">
        <span className="mb-3 grid size-11 place-items-center rounded-full bg-warning-soft text-warning">
          <ShieldAlert className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">無法存取此頁</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">這個頁面只有管理員可以開啟。</p>
        <a
          href="/"
          className="mt-4 text-sm font-medium text-link underline-offset-4 hover:underline"
        >
          回到我的工作區
        </a>
      </div>
    );
  switch (route) {
    case "/":
      return <AppsPage />;
    case "/admin":
      return <ConsoleOverview viewer={me.id} />;
    // One element per section, so moving between its tabs keeps it mounted.
    case "/account":
    case "/account/nas":
    case "/account/notifications":
    case "/account/app-consents":
      return <AccountSection route={route} me={me} onMeChanged={onMeChanged} />;
    case "/notifications":
      return <InboxPage me={me} navigate={navigate} />;
    case "/announcements":
      return <AnnouncementsPage me={me} navigate={navigate} />;
    case "/admin/nas":
      return <NasAdminPage currentUserId={me.id} />;
    case "/admin/tokens":
      return <AdminTokensPage />;
    case "/security":
    case "/security/passkeys":
    case "/security/authenticator":
    case "/security/linked":
    case "/security/sessions":
    case "/security/tokens":
      return <SecuritySection route={route} me={me} onLogout={onLogout} />;
    case "/admin/users":
      return <UsersPage currentUserId={me.id} onMeChanged={onMeChanged} />;
    case "/admin/apps":
    case "/admin/routes":
    case "/services/apps":
    case "/services/routes":
      return (
        <CatalogPage
          base={route}
          goTo={goTo}
          viewer={{ id: me.id, isAdmin: me.roles.includes("admin") }}
        />
      );
    case "/admin/notifications":
      return <NotificationLogPage />;
    case "/status":
      return (
        <StatusPage me={me} root={{ label: contextLabel[context], href: contextHome[context] }} />
      );
    case "/admin/roles":
      return <RolesPage />;
    case "/admin/sign-in":
      return <SignInProtectionPage />;
    case "/admin/sync":
      return <SyncPage />;
    case "/admin/audit":
      return <AuditPage />;
    case "/docs/gateway":
      return <GatewayDocsPage />;
  }
}

/** Pages that draw their own header with breadcrumbs (the rest get the shell's trail). */
const ownHeader = new Set<RoutePath>([
  "/admin",
  "/account",
  "/account/nas",
  "/account/notifications",
  "/account/app-consents",
  "/notifications",
  "/announcements",
  "/status",
  "/security",
  "/security/passkeys",
  "/security/authenticator",
  "/security/linked",
  "/security/sessions",
  "/security/tokens",
  "/admin/tokens",
  "/services/apps",
  "/services/routes",
  "/admin/apps",
  "/admin/routes",
  "/admin/users",
  "/admin/audit",
  "/admin/nas",
  "/admin/notifications",
  "/admin/roles",
  "/admin/sign-in",
  "/admin/sync",
]);

/** Applies the console split's moved paths in place; true when the URL changed. */
function applyRedirect(roles: readonly string[]): boolean {
  const target = redirectFor(window.location.pathname, roles);
  if (!target) return false;
  rewriteUrl(target + window.location.search);
  return true;
}

function Dashboard({
  me,
  onLogout,
  onMeChanged,
}: {
  me: Me;
  onLogout: () => void;
  onMeChanged: () => Promise<void>;
}) {
  const isAdmin = me.roles.includes("admin");
  useEffect(() => {
    // Once per page load, even when React re-runs effects in development.
    const notice = pendingOAuthNotice;
    pendingOAuthNotice = null;
    if (notice?.kind === "linked") toast.success("已連結帳號，之後可以用它登入。");
    // Back from re-verifying in this window (Apple web apps): the action itself did not run.
    else if (notice?.kind === "reauthed") toast.success("已驗證，請再操作一次。");
    else if (notice?.kind === "error") toast.error(notice.message);
  }, []);
  const [route, setRoute] = useState<RoutePath>(() => {
    applyRedirect(me.roles);
    return currentRoute();
  });
  // The context last used (admins): shared pages stay in it, and the home page opens it.
  const [remembered, setRemembered] = useState<ConsoleContext>(() =>
    isAdmin ? contextOf(route, rememberedContext()) : "workspace",
  );
  const [pathname, setPathname] = useState(() => window.location.pathname);
  // Mail-like pages with a list beside a reader are fixed panes from 1024 px, not narrow pages.
  const panes = useMediaQuery(PANES_QUERY);
  /** Shows a page; one that belongs to one context makes that the remembered context. */
  function enter(next: RoutePath) {
    setRoute(next);
    if (!isAdmin) return;
    setRemembered((previous) => {
      const own = contextOf(next, previous);
      if (own !== previous) rememberContext(own);
      return own;
    });
  }
  const context = isAdmin ? contextOf(route, remembered) : "workspace";
  const trail = trailFor(route, context);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const returnTo = continuation();

  // Follow the URL: browser back/forward, and sections moving between their own pages.
  useEffect(() => {
    const onPopState = () => {
      applyRedirect(me.roles);
      const next = currentRoute();
      void prepareRouteData(next, canOpenRoute(next, me.roles));
      void prepareRouteComponent(next);
      enter(next);
      setPathname(window.location.pathname);
    };
    const onPath = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    window.addEventListener(PATH_CHANGED, onPath);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener(PATH_CHANGED, onPath);
    };
    // `enter` only calls state setters; the listener follows the roles.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [me.roles]);
  useEffect(() => {
    document.title = `${routeLabel(route)} · Keyway`;
  }, [route]);
  // ⌘K / Ctrl K opens the palette from anywhere (not over a ceremony, which owns the keys).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (document.querySelector("[data-focus-layout]")) return;
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Loads a destination's reads and code on intent (a hover, a focus or a press). */
  useEffect(() => {
    setPrefetch((href) => {
      const [path = "/"] = href.split("?");
      const next = routeOf(path);
      void prepareRouteData(next, canOpenRoute(next, me.roles));
      void prepareRouteComponent(next);
    });
    return () => setPrefetch(undefined);
  }, [me.roles]);

  function navigate(href: string, options: NavigateOptions = {}) {
    // After a release, the page change itself loads the new build.
    if (hasNewRelease()) return window.location.assign(href);
    const [path = "/", query = ""] = href.split("?");
    const target = (redirectFor(path, me.roles) ?? path) + (query ? `?${query}` : "");
    // Back to the page we came from: pop it (popstate shows it, scrolled where it was).
    if (options.back && previousIs(target)) return appBack();
    const next = routeOf(target.split("?")[0]!);
    // A tab of the same section keeps focus where it is (on the tab).
    const changed = sectionOf(next) !== sectionOf(route);
    // Begin the shared read immediately, without delaying the page's existing entrance.
    void prepareRouteData(next, canOpenRoute(next, me.roles));
    void prepareRouteComponent(next);
    if (window.location.pathname + window.location.search !== target) pushUrl(target);
    // The page already open (its tab tapped again): back to its top, as on iOS.
    else scrollContentTo(0);
    enter(next);
    setPathname(window.location.pathname);
    window.dispatchEvent(new Event(LOCATION_CHANGED));
    if (changed) document.getElementById("main-content")?.focus();
  }
  const goTo = (path: RoutePath) => navigate(path);
  function switchContext(to: ConsoleContext) {
    rememberContext(to);
    setRemembered(to);
    navigate(switchTarget(window.location.pathname, to));
  }
  selectGettingStartedAccount(me.id);
  const setup = useGettingStarted();
  const touring = useTourActive();
  useGettingStartedLauncher(setup, returnTo !== null || touring);
  const [setupUsed, setSetupUsed] = useState(false);
  if (setup.open && !setupUsed) setSetupUsed(true);
  // Tours: who may run which, and how they open pages; `?tour=<id>` starts one (documentation).
  useEffect(() => {
    setTourContext({ roles: me.roles, navigate });
    return () => setTourContext(null);
    // `navigate` reads the current location each call.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [me.roles]);
  useEffect(() => {
    const id = tourFromSearch(window.location.search);
    if (!id) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("tour");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    startTour(id);
  }, [pathname]);
  const [tourUsed, setTourUsed] = useState(false);
  if (touring && !tourUsed) setTourUsed(true);
  useNotificationWorker(navigate);

  async function signOut() {
    setSigningOut(true);
    try {
      await logout();
      onLogout();
    } catch (failure) {
      toast.error(errorMessage(failure, "登出失敗，請稍後重試。"));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <NavigateProvider navigate={navigate}>
      <ReauthProvider userId={me.id}>
        <AppShell
          me={me}
          route={route}
          pathname={pathname}
          context={context}
          // Pages with their own header show their parent as a back link already: the phone's
          // top bar does not repeat it.
          trail={ownHeader.has(route) ? trail.slice(0, 2) : trail}
          navigate={navigate}
          onSwitchContext={switchContext}
          onOpenPalette={() => setPaletteOpen(true)}
          onSignOut={() => void signOut()}
          signingOut={signingOut}
          onOpenSetup={openGettingStarted}
          setupLabel={menuLabel(setup.progress)}
        >
          {returnTo && <SsoContinue href={returnTo} />}
          <ViewTransition
            viewKey={sectionOf(route)}
            depth={Math.max(trail.length - 2, 0)}
            // Pages with desktop panes are fixed: they fade, never move, and fill the window.
            viewportFixed={panes && paneRoutes.has(route)}
            className={
              panes && paneRoutes.has(route) ? undefined : pageWidthClass(pageWidth(route))
            }
          >
            {/* Wide screens: where the page sits; phones show its parent in the top bar. */}
            {!ownHeader.has(route) && trail.length > 1 && (
              <Breadcrumbs items={trail} className="hidden sm:block" />
            )}
            <RouteBoundary key={sectionOf(route)}>
              <Suspense fallback={<RoutePending route={route} />}>
                <Screen
                  context={context}
                  route={route}
                  me={me}
                  onLogout={onLogout}
                  goTo={goTo}
                  navigate={navigate}
                  onMeChanged={onMeChanged}
                />
              </Suspense>
            </RouteBoundary>
          </ViewTransition>
        </AppShell>
        {!me.recoveryRequired && <SignInApprovalHost key={me.id} />}
        {setupUsed && (
          <Suspense fallback={null}>
            <GettingStartedScreen setup={setup} />
          </Suspense>
        )}
        {tourUsed && (
          <Suspense fallback={null}>
            <TourHost />
          </Suspense>
        )}
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          me={me}
          context={context}
          navigate={navigate}
        />
      </ReauthProvider>
    </NavigateProvider>
  );
}

function CenteredScreen({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center px-6">{children}</div>;
}

/** What is left of the boot screen's 300 ms when this module loads (the page's start). */
const sessionCheckDelay = Math.max(
  0,
  LOADING_DELAY_MS - (typeof performance === "undefined" ? 0 : performance.now()),
);

/**
 * The session check: the background for the first 300 ms, then the mark alone (no sentence).
 * The clock started with the page, so the boot screen's own 300 ms is not waited for twice.
 */
function SessionCheck() {
  const visible = useDelayedPending(true, { delay: sessionCheckDelay });
  return (
    <output aria-label="正在確認登入狀態" className="grid place-items-center">
      {visible && <BrandMark className="size-11" />}
    </output>
  );
}

const GuestEntry = lazy(() => import("@/features/guest-access/entry"));
export function App() {
  const path = window.location.pathname;
  if (path === "/guest" || path === "/gateway/sign-in" || path.startsWith("/g/l/"))
    return (
      <TooltipProvider delayDuration={200}>
        <Suspense
          fallback={
            <CenteredScreen>
              <SessionCheck />
            </CenteredScreen>
          }
        >
          <GuestEntry path={path} />
        </Suspense>
      </TooltipProvider>
    );
  return <MemberApp />;
}
function MemberApp() {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [revision, setRevision] = useState(0);
  // Signed out here: the sign-in page says so, instead of looking like nothing happened.
  const [signedOut, setSignedOut] = useState(false);
  function endSession() {
    queryClient.clear();
    setSession({ status: "guest" });
  }
  function signedOutHere() {
    setSignedOut(true);
    endSession();
  }
  async function refreshMe() {
    const me = await getMe();
    setSession((current) =>
      current.status === "ready" && current.me.id === me.id ? { ...current, me } : current,
    );
  }
  useEffect(() => {
    // Any query or action that finds the central session ended lands here once: private data
    // is already cleared; show sign-in and say why (only if someone was signed in).
    const expired = () =>
      setSession((current) => {
        if (current.status === "ready")
          toast.info("登入已結束，請重新登入。", {
            id: "session-ended",
            description: "可能已逾期、在其他裝置登出，或帳號狀態已變更。",
          });
        return { status: "guest" };
      });
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => window.removeEventListener(SESSION_EXPIRED, expired);
  }, []);
  useEffect(() => {
    if (session.status !== "ready") document.title = "Keyway";
    if (session.status === "ready") {
      // Push to this browser is tied to its session, so its own requests skip it.
      void refreshPushHere().catch(() => undefined);
    }
  }, [session.status]);
  useEffect(() => {
    const controller = new AbortController();
    getMe(controller.signal)
      .then((me) => {
        if (controller.signal.aborted) return;
        // An existing central session also resumes an app's trusted sign-in transaction.
        const next = continuation();
        // Re-verification stays here until it succeeds; it then continues on its own.
        if (next && !me.recoveryRequired && !reauthPath()) return window.location.assign(next);
        setSession({ status: "ready", me });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) endSession();
        else
          setSession({
            status: "error",
            message: errorMessage(error, "服務暫時無法連線。"),
          });
      });
    return () => controller.abort();
  }, [revision]);

  let screen: ReactNode;
  const path = window.location.pathname;
  // An invitation link: works signed in or not, and signs the invited person in.
  if (path.startsWith("/invite/"))
    screen = (
      <Suspense fallback={null}>
        <InvitePage
          token={decodeURIComponent(path.slice("/invite/".length))}
          onAuthenticated={(me) => {
            queryClient.clear();
            rewriteUrl("/");
            setSignedOut(false);
            setSession({ status: "ready", me });
          }}
        />
      </Suspense>
    );
  else if (session.status === "loading")
    screen = (
      <CenteredScreen>
        <SessionCheck />
      </CenteredScreen>
    );
  else if (session.status === "error")
    screen = (
      <CenteredScreen>
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center">
          <BrandMark className="mx-auto size-11" />
          <h1 className="mt-5 text-xl font-semibold">暫時無法開啟</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-muted-foreground">
            {session.message}
          </p>
          <Button
            className="mt-6 rounded-full"
            onClick={() => {
              setSession({ status: "loading" });
              setRevision((value) => value + 1);
            }}
          >
            <RefreshCw />
            重新連線
          </Button>
        </div>
      </CenteredScreen>
    );
  else if (session.status === "guest")
    screen = (
      <LoginPage
        returnTo={continuation()}
        initialError={oauthResult?.kind === "error" ? oauthResult.message : undefined}
        initialNotice={signedOut ? "已登出。" : undefined}
        needsSecondStep={oauthResult?.kind === "second-step"}
        onAuthenticated={(me) => {
          // Signed in on behalf of an app: go straight back to its (validated) sign-in step.
          const next = continuation();
          if (next && !me.recoveryRequired) window.location.assign(next);
          else {
            queryClient.clear();
            setSignedOut(false);
            setSession({ status: "ready", me });
          }
        }}
      />
    );
  else if (session.me.recoveryRequired)
    screen = (
      <ReauthProvider userId={session.me.id}>
        <Suspense fallback={<RoutePending route="/security/authenticator" />}>
          <RecoveryScreen
            onSignOut={async () => {
              await logout();
              endSession();
            }}
          />
        </Suspense>
      </ReauthProvider>
    );
  else if (reauthPath() && continuation())
    screen = (
      <CenteredScreen>
        <Suspense fallback={null}>
          <ReauthContinuePage userId={session.me.id} returnTo={continuation()!} />
        </Suspense>
      </CenteredScreen>
    );
  else screen = <Dashboard me={session.me} onLogout={signedOutHere} onMeChanged={refreshMe} />;

  return (
    <TooltipProvider delayDuration={200}>
      {screen}
      <Toaster position="top-center" />
    </TooltipProvider>
  );
}
