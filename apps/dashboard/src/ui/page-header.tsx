import { Check, Copy, Loader2 } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "./hooks/use-media-query.js";
import { useDelayedPending } from "./loading.js";
import { cn } from "./lib/utils.js";
import { Bleed } from "./bleed.js";
import { BackLink, Breadcrumbs, type Crumb } from "./breadcrumbs.js";
import { InfoTip } from "./info-tip.js";
import {
  claimNavBar,
  releaseNavBar,
  setHeaderInfo,
  setNavBarSlots,
  setNavBarCollapsed,
  useNavBarState,
} from "./nav-bar-state.js";
import { parentOf } from "./navigation/parent.js";
import { useRouteName, useRouteTrail, withOwnTitle } from "./navigation/route-chrome.js";
import { CompactOverride, useDetailPane } from "./navigation/detail-pane.js";
import { sectionSurface } from "./list.js";
import { headerGap, type } from "./tokens.js";

/**
 * A section's own crumbs (up to and including the section), for its header on wide screens:
 * the header's breadcrumbs end at the open tab, but the phone/tablet back link leads out of the
 * section, not to the section itself (‹ 成員 on a member's 角色 tab, never ‹ 王小明).
 */
export const SectionCrumbs = createContext<Crumb[] | null>(null);

/** Below this width the shell draws the phone/tablet nav bar. */
const BAR_QUERY = "(max-width: 1023.98px)";

/**
 * The header of every page (docs/UI-PATTERNS.md §2), iOS style.
 *
 * - `phoneTitle` (phones and tablets; `"bar"` unless said):
 *   - `"bar"`: the title sits in the top bar from the first frame, and the content starts at
 *     once. Lists and tools: 應用, 收件匣, 成員, 權杖, a route or a machine's sub-pages.
 *   - `"large"`: a large title that moves into the bar once it scrolls away. Landing pages:
 *     伺服器, 帳號安全, 個人資料.
 *   Desktops always show the large title; a compact bar takes over once it scrolls away.
 * - `info`: the explanation behind the title's ⓘ. Never a paragraph under the title.
 * - `actions`: the page's actions, at the nav bar's trailing edge (DESIGN.md §7): `NavAddButton`
 *   (＋), `NavMoreMenu` (⋯), or a form's 儲存 (`NavButton`). Phones and tablets: in the top bar,
 *   before the bell. Desktops: at the end of the title's line, and in the compact bar once the
 *   large title has scrolled away.
 * - `status`: a pill beside the title. `subtitle`: one short line under it. `copyId`: an ID
 *   to copy, in mono.
 * - `refreshing`: a background read is running: a small spinner in a space kept for it, shown
 *   only when the read lasts past 300 ms.
 * - `navTitle`: the bar's text when `title` is not plain text.
 * - `size="medium"`: a smaller title, for a page beside a list (a mail folder).
 * - `layout="pane"`: desktop split views (`SplitPanes`): no large title or breadcrumbs above
 *   the panes; a small title with its ⓘ (and `subtitle` after it, muted) in the first pane's
 *   bar, actions at the bar's end. Phones keep the usual header.
 *
 * **Back** (DESIGN.md §7): every page below another has `‹ parent` at every width, from one rule
 * (`parentOf` its breadcrumbs, or its section's): in the shell's nav bar below 1024 px; from
 * 1024 px at the start of the breadcrumbs' line, and at the start of the compact bar once the
 * title has scrolled away. A product's own page (我的工作區 › 帳號安全) has none. A page below a
 * section's tab shown inside the section's pane (`SectionLayout` `below`) draws the pane's
 * heading instead: `‹ parent` over a small title, at every width from 768 px.
 *
 * Render it as a direct child of the page, so the compact bar can stick over the whole page.
 */
export function PageHeader({
  title,
  navTitle,
  info,
  actions,
  breadcrumbs: given,
  status,
  subtitle,
  copyId,
  refreshing: refreshingNow = false,
  phoneTitle = "bar",
  size = "large",
  layout = "page",
  className,
}: {
  title: ReactNode;
  navTitle?: string;
  info?: ReactNode;
  actions?: ReactNode;
  /**
   * Only for a page outside the app's route table (none in Portal): the trail comes from the
   * table (`RouteTrailProvider`), with this page's title as its last crumb.
   */
  breadcrumbs?: Crumb[];
  status?: ReactNode;
  subtitle?: ReactNode;
  copyId?: { value: string; label?: string };
  refreshing?: boolean;
  phoneTitle?: "bar" | "large";
  size?: "large" | "medium";
  layout?: "page" | "pane";
  className?: string;
}) {
  // A background read shows its spinner only past 300 ms, like every other (DESIGN.md §6.1): a
  // cached page revisited never flashes one.
  const refreshing = useDelayedPending(refreshingNow);
  const plain = navTitle ?? (typeof title === "string" ? title : undefined);
  // A product's own page (我的工作區 › 帳號安全) has no back link; deeper pages do.
  const section = useContext(SectionCrumbs);
  // The route table's trail. A section's header shows the whole trail (down to a page below a
  // tab); any other header is the page itself: its title is the last crumb, and names its URL.
  const routeTrail = useRouteTrail();
  const breadcrumbs =
    given ?? (routeTrail ? (section ? routeTrail : withOwnTitle(routeTrail, plain)) : undefined);
  // Its full title (伺服器, not the bar's short Connect) is what pages below it say.
  useRouteName(
    !given && !section ? routeTrail?.at(-1)?.href : undefined,
    typeof title === "string" ? title : plain,
  );
  const back = parentOf(section ?? breadcrumbs);
  const pane = useDetailPane();
  const override = useContext(CompactOverride);
  const heading = useRef<HTMLHeadingElement>(null);
  const actionSlot = useRef<HTMLDivElement>(null);
  const noticeSlot = useRef<HTMLDivElement>(null);
  const barShell = useMediaQuery(BAR_QUERY);
  const pinned = phoneTitle === "bar" && barShell;
  const bar = useNavBarState();
  const shownInfo = info ? { label: plain ?? "這一頁", content: info } : bar.subInfo;
  // The crumb's handler changes every render; the bar is re-claimed only when the target does.
  const backRef = useRef(back);
  const infoRef = useRef(info);
  useLayoutEffect(() => {
    backRef.current = back;
    infoRef.current = info;
  });
  const backKey = back ? `${back.href}\n${back.label}` : "";
  const [collapsed, setCollapsed] = useState(false);
  const token = useRef(0);
  // The shell's bar follows this page: its back link, and its title once pinned or scrolled.
  // Inside a section's pane the section header keeps the bar; this header only names the pane.
  const paneParent = pane ? parentOf(breadcrumbs) : undefined;
  const paneBack =
    paneParent && pane?.section && paneParent.href === pane.section.href
      ? { ...paneParent, label: pane.section.tab }
      : paneParent;
  const paneBackKey = paneBack ? `${paneBack.href}\n${paneBack.label}` : "";
  const paneBackRef = useRef(paneBack);
  useLayoutEffect(() => {
    paneBackRef.current = paneBack;
  });
  useLayoutEffect(() => {
    if (!pane) return;
    pane.setHeading({ back: paneBackRef.current, title: plain });
    return () => pane.setHeading(null);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [pane?.setHeading, paneBackKey, plain]);
  useLayoutEffect(() => {
    if (pane) return;
    const own = claimNavBar(backRef.current, plain, {
      actions: actionSlot.current,
      notice: noticeSlot.current,
      pinned,
      info: infoRef.current ? { label: plain ?? "這一頁", content: infoRef.current } : undefined,
    });
    token.current = own;
    const node = heading.current;
    // The page scrolls in its nearest scrolling ancestor. Inside a fixed pane (the desktop
    // mailbox) the title never scrolls away, so it never collapses.
    const root = node ? scrollParent(node) : null;
    let observer: IntersectionObserver | undefined;
    if (node && root && typeof IntersectionObserver === "function") {
      const wide = !window.matchMedia?.(BAR_QUERY).matches;
      observer = new IntersectionObserver(
        ([entry]) => {
          // A heading not laid out yet (a zero box at the origin) has not scrolled away.
          const box = entry!.boundingClientRect;
          const away =
            !entry!.isIntersecting && box.height > 0 && box.top < (entry!.rootBounds?.top ?? 0) + 1;
          setCollapsed(away);
          setNavBarCollapsed(own, away);
        },
        // On wide screens the compact bar (48 px) covers the top of the content.
        { root, rootMargin: wide ? "-48px 0px 0px 0px" : "0px" },
      );
      observer.observe(node);
    }
    return () => {
      observer?.disconnect();
      releaseNavBar(own);
    };
  }, [backKey, plain, pinned, pane]);
  // The slots move when the actions join the top bar (it mounts with the shell).
  useLayoutEffect(() => {
    if (token.current)
      setNavBarSlots(token.current, { actions: actionSlot.current, notice: noticeSlot.current });
  });
  // A changed explanation (a count in it) reaches the bar without re-claiming it.
  useEffect(() => {
    if (token.current) updateHeaderInfo(token.current, info, plain);
  }, [info, plain]);

  const spinner = (
    <Loader2
      className={cn(
        "size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none",
        !refreshing && "invisible",
      )}
      aria-label={refreshing ? "正在更新" : undefined}
      aria-hidden={!refreshing}
    />
  );
  const actionArea = (
    <>
      {actions}
      <div ref={actionSlot} data-slot="" className="contents" />
    </>
  );
  // Phones and tablets: the actions join the top bar's trailing buttons (iOS).
  const navSlot = barShell && bar.navActions?.isConnected ? bar.navActions : null;
  const hasSummary = Boolean(status || subtitle || copyId);
  const titleFont = size === "medium" ? type.title : type.largeTitle;

  if (pane && layout !== "pane")
    return (
      <PaneHeading
        back={paneBack}
        title={title}
        info={info ? { label: plain ?? "這一頁", content: info } : pane.info}
        status={status}
        subtitle={subtitle}
        copyId={copyId}
        spinner={spinner}
        actions={actions}
        setActions={pane.setActions}
        noticeSlot={noticeSlot}
        className={className}
      />
    );

  if (layout === "pane")
    return (
      <header className={cn("flex min-w-0 flex-1 items-center gap-2", className)}>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          {/* The ⓘ in the title's line box, never a flex item: it centres on the text. */}
          <span className="shrink-0 text-[17px] leading-tight font-semibold">
            <h1 ref={heading} className="inline">
              {title}
            </h1>
            {shownInfo && <InfoTip label={shownInfo.label}>{shownInfo.content}</InfoTip>}
          </span>
          {subtitle && (
            <span className="min-w-0 truncate text-[13px] text-muted-foreground">{subtitle}</span>
          )}
        </div>
        {spinner}
        {(actions || status) && (
          <div className="flex shrink-0 items-center gap-1.5">
            {status}
            {actionArea}
          </div>
        )}
        <div ref={noticeSlot} hidden />
      </header>
    );

  return (
    <>
      <CompactBar
        title={override ? override.title : plain}
        back={override ? override.back : back}
        collapsed={collapsed && !barShell}
        refreshing={refreshing}
        actions={barShell ? null : actions}
      />
      <header
        // A pinned title leaves nothing but a status or actions here: the content (a toolbar,
        // the first section) starts right under the bar.
        className={cn(pinned ? "-mt-2 empty:hidden" : headerGap, className)}
        data-phone-title={phoneTitle}
      >
        {breadcrumbs ? (
          <Breadcrumbs
            items={breadcrumbs}
            back={back}
            className={phoneTitle === "bar" ? "hidden lg:flex" : "hidden sm:flex"}
          />
        ) : (
          back && (
            <div className="mb-2 hidden lg:flex">
              <BackLink crumb={back} />
            </div>
          )
        )}
        {/* The title's first line: the title, its ⓘ, a status, and the actions. */}
        {/* The row spans the content, so the actions end where the page's content ends; only
            the title keeps a reading width. */}
        <div className={cn("flex items-start gap-3", pinned && "sr-only")}>
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 lg:[&>span:first-child]:max-w-3xl",
              titleFont,
            )}
          >
            {/* The ⓘ shares the title's element, so it is sized and centred on its line. */}
            <span className="min-w-0 self-baseline text-balance break-words">
              <h1 ref={heading} className="inline">
                {title}
              </h1>
              {/* Pinned: the ⓘ is in the top bar, after the title there. */}
              {shownInfo && !pinned && (
                <InfoTip label={shownInfo.label}>{shownInfo.content}</InfoTip>
              )}
            </span>
            {status && <TitleStatus>{status}</TitleStatus>}
            {spinner}
          </div>
          {!pinned && (
            // As tall as the title's line, so the actions are centred on it. Once the title has
            // scrolled away the compact bar carries them.
            <div
              inert={collapsed && !barShell}
              className={cn("flex h-[1lh] shrink-0 items-center gap-1", titleFont)}
            >
              {!navSlot && actionArea}
            </div>
          )}
        </div>
        {pinned && hasSummary && (
          <SummaryCard
            status={status}
            subtitle={subtitle}
            copyId={copyId}
            refreshing={refreshing}
            actions={navSlot ? null : actionArea}
          />
        )}
        {/* The page's actions in the top bar (phones and tablets). */}
        {navSlot && createPortal(actionArea, navSlot)}
        {pinned && !navSlot && !hasSummary && actionArea}
        {!pinned && (subtitle || copyId) && (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
            {subtitle && <p className={cn(type.secondary, "min-w-0")}>{subtitle}</p>}
            {copyId && <CopyId {...copyId} />}
          </div>
        )}
        <div ref={noticeSlot} className="mt-3 empty:hidden" />
      </header>
    </>
  );
}

/**
 * Phones with the title in the bar: the page's facts (a status, one line, an ID) and its actions
 * sit on one card, the same surface as the sections below, never as loose lines on the page.
 */
function SummaryCard({
  status,
  subtitle,
  copyId,
  refreshing,
  actions,
}: {
  status?: ReactNode;
  subtitle?: ReactNode;
  copyId?: { value: string; label?: string };
  refreshing?: boolean;
  actions: ReactNode;
}) {
  return (
    <div className={cn(sectionSurface, "mt-2 mb-4 grid gap-1 px-4 py-3")}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {status ?? (subtitle && <p className={cn(type.rowLabel, "min-w-0")}>{subtitle}</p>)}
          {refreshing && (
            <Loader2
              className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-label="正在更新"
            />
          )}
        </div>
        {actions && <div className="-my-1 flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
      {status && subtitle && <p className={cn(type.secondary, "min-w-0")}>{subtitle}</p>}
      {copyId && (
        <div>
          <CopyId {...copyId} />
        </div>
      )}
    </div>
  );
}

/**
 * Desktops: the compact title, centred in a 48 px bar, once the large title has gone; the page's
 * actions at its end.
 */
function CompactBar({
  title,
  back,
  collapsed,
  refreshing,
  actions,
}: {
  title?: string;
  back?: Crumb;
  collapsed: boolean;
  refreshing?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-30 hidden h-0 lg:block" aria-hidden={!collapsed}>
      <div
        inert={!collapsed}
        className={cn(
          // The bar's contents stay on the column; its backdrop and hairline span the whole
          // content area (Bleed).
          "absolute inset-x-0 top-0 isolate flex h-12 items-center justify-center transition-opacity duration-200 motion-reduce:transition-none",
          back ? "px-40" : "px-24",
          collapsed ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <Bleed className="border-b border-border" />
        {back && (
          <div className="absolute inset-y-0 left-0 flex max-w-36 items-center">
            <BackLink crumb={back} />
          </div>
        )}
        <span className={cn("relative min-w-0", type.barTitle, "text-[15px]")}>
          <span className="block truncate">{title}</span>
          {/* After the title, outside its box: the centred title never moves. */}
          {refreshing && (
            <Loader2
              className="absolute top-1/2 left-full ml-2 size-4 -translate-y-1/2 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          )}
        </span>
        {actions && (
          <div className="absolute inset-y-0 right-0 flex items-center gap-1">
            {collapsed && actions}
          </div>
        )}
      </div>
    </div>
  );
}

/** The nearest ancestor that scrolls; null inside a fixed pane, which never scrolls away. */
function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let element = node.parentElement; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (style.position === "fixed") return null;
    if (/(auto|scroll)/.test(style.overflowY)) return element;
  }
  return null;
}

function updateHeaderInfo(token: number, info: ReactNode, title: string | undefined) {
  setHeaderInfo(token, info ? { label: title ?? "這一頁", content: info } : undefined);
}

function CopyId({ value, label = "ID" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `已複製${label}` : `複製${label}：${value}`}
      onClick={() =>
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => undefined,
        )
      }
      className="group relative -ml-1 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full px-1 font-mono text-[12px] text-muted-foreground before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] hover:text-foreground"
    >
      <span className="truncate">{value}</span>
      {copied ? (
        <Check className="size-3.5 shrink-0 text-success" aria-hidden />
      ) : (
        <Copy className="size-3.5 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden />
      )}
    </button>
  );
}

/**
 * The heading of a page shown inside a section's pane (`SectionLayout` `below`): `‹ parent`,
 * then the page's title as a small heading with its ⓘ, status and actions (the same line as a
 * tab's `TabIntro`), then its subtitle. The section's header above keeps the large title.
 */
function PaneHeading({
  back,
  title,
  info,
  status,
  subtitle,
  copyId,
  spinner,
  actions,
  setActions,
  noticeSlot,
  className,
}: {
  back?: Crumb;
  title: ReactNode;
  info?: { label: string; content: ReactNode };
  status?: ReactNode;
  subtitle?: ReactNode;
  copyId?: { value: string; label?: string };
  spinner: ReactNode;
  actions?: ReactNode;
  setActions: (element: HTMLElement | null) => void;
  noticeSlot: React.RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  return (
    <header className={cn("mb-3", className)} data-pane-heading="">
      {back && (
        <div className="mb-1 flex">
          <BackLink crumb={back} />
        </div>
      )}
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h2
            className={cn(
              "min-w-0 self-baseline font-semibold tracking-tight break-words",
              type.barTitle,
            )}
          >
            {title}
            {info && <InfoTip label={info.label}>{info.content}</InfoTip>}
          </h2>
          {status && <TitleStatus>{status}</TitleStatus>}
          {spinner}
        </div>
        <div ref={setActions} className="flex shrink-0 items-center gap-2 empty:hidden">
          {actions}
        </div>
      </div>
      {(subtitle || copyId) && (
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
          {subtitle && <p className={cn(type.secondary, "min-w-0")}>{subtitle}</p>}
          {copyId && <CopyId {...copyId} />}
        </div>
      )}
      <div ref={noticeSlot} className="mt-3 empty:hidden" />
    </header>
  );
}

/**
 * A status beside a title (「• 線上」): on the title's baseline, so the small word sits on the
 * same line as the large one instead of floating at its box's middle (2026-12-09). The dot opts
 * out of the baseline and centres on the word's own line.
 */
function TitleStatus({ children }: { children: ReactNode }) {
  return (
    <span className="flex self-baseline text-base font-normal [&>*]:items-baseline [&>*>[aria-hidden]]:self-center">
      {children}
    </span>
  );
}
