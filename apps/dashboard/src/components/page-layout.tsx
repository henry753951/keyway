import { Check, CircleAlert, Copy, Loader2, RefreshCw } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/use-media-query";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";
import { InfoTip } from "./info-tip";
import { parentOf } from "@/lib/navigation/parent";
import {
  claimNavBar,
  getPhoneDock,
  releaseNavBar,
  setNavBarCollapsed,
  setNavBarDocked,
} from "./nav-bar-state";

/**
 * A section's own crumbs (up to and including the section), for its header on wide screens:
 * the header's breadcrumbs end at the open tab, but the phone/tablet back link leads out of the
 * section, not to the section itself (‹ 成員 on a member's 角色 tab, never ‹ 王小明).
 */
export const SectionCrumbs = createContext<Crumb[] | null>(null);

/**
 * The nav bar of every page (docs/UI-PATTERNS.md §2): a large title that collapses into a
 * compact sticky bar once it scrolls away, iOS style. On phones and tablets the shell's top bar
 * shows the compact title and the back link (the parent crumb); on wide screens this header
 * draws its own compact bar. Wide screens also show the breadcrumbs above the title.
 *
 * - `description`: never shown as a paragraph; it sits behind an ⓘ next to the title.
 * - `actions`: on the title's line, right-aligned (an 編輯 text button, a ⋯ menu, 新增).
 * - `status`: a pill or StatusText beside the title. `resourceId`: copyable, in mono.
 * - `refreshing`: a background read is running (a small spinner, never a skeleton).
 * - `navTitle`: the compact bar's text when `title` is not plain text.
 *
 * Once the title has scrolled away, the title line's actions (with anything a form put there,
 * such as SaveBar's 儲存) move into a bar so they never scroll away with it: the compact bar on
 * wide screens, and on phones and tablets the shell's bar, on drill-in pages only (pages with a
 * back link), where they take the place of the bell and account menu, as on iOS.
 *
 * Render it as a direct child of the page (not inside another box), so the compact bar can
 * stick over the whole page.
 */
export function PageHeader({
  title,
  navTitle,
  description,
  eyebrow,
  actions,
  breadcrumbs,
  status,
  resourceId,
  refreshing,
  className,
}: {
  title: ReactNode;
  navTitle?: string;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  status?: ReactNode;
  resourceId?: { value: string; label?: string };
  refreshing?: boolean;
  className?: string;
}) {
  const plain = navTitle ?? (typeof title === "string" ? title : undefined);
  // A product's own page (我的工作區 › 帳號安全) has no back link; deeper pages do.
  const section = useContext(SectionCrumbs);
  const trail = section ?? breadcrumbs;
  const back = parentOf(trail);
  const heading = useRef<HTMLHeadingElement>(null);
  const actionSlot = useRef<HTMLDivElement>(null);
  const noticeSlot = useRef<HTMLDivElement>(null);
  const infoSlot = useRef<HTMLSpanElement>(null);
  const actionRow = useRef<HTMLDivElement>(null);
  const actionBox = useRef<HTMLDivElement>(null);
  const barActions = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery("(min-width: 1024px)");
  // The crumb's handler changes every render; the bar is re-claimed only when the target does.
  const backRef = useRef(back);
  useLayoutEffect(() => {
    backRef.current = back;
  });
  const backKey = back ? `${back.href}\n${back.label}` : "";
  const [collapsed, setCollapsed] = useState(false);
  const navToken = useRef(0);
  // The shell's bar follows this page: its back link now, its title once it has scrolled away.
  useLayoutEffect(() => {
    const token = claimNavBar(backRef.current, plain, {
      actions: actionSlot.current,
      notice: noticeSlot.current,
      info: infoSlot.current,
    });
    navToken.current = token;
    const node = heading.current;
    const root = document.getElementById(SCROLL_ROOT_ID);
    let observer: IntersectionObserver | undefined;
    if (node && root && typeof IntersectionObserver === "function") {
      const wide = window.matchMedia?.("(min-width: 1024px)").matches;
      observer = new IntersectionObserver(
        ([entry]) => {
          const away =
            !entry!.isIntersecting &&
            entry!.boundingClientRect.top < (entry!.rootBounds?.top ?? 0) + 1;
          setCollapsed(away);
          setNavBarCollapsed(token, away);
        },
        // On wide screens the compact bar (48 px) covers the top of the content.
        { root, rootMargin: wide ? "-48px 0px 0px 0px" : "0px" },
      );
      observer.observe(node);
    }
    return () => {
      observer?.disconnect();
      releaseNavBar(token);
    };
  }, [backKey, plain]);
  // The same nodes move, not a copy: open menus, SaveBar's portal and focus targets stay valid.
  // Inside this header React only ever removes the header as a whole; the shell's bar is
  // outside it, so the cleanup puts the box home before the page leaves.
  const place = !collapsed ? "home" : wide ? "bar" : back ? "phone" : "home";
  useLayoutEffect(() => {
    const box = actionBox.current;
    const home = actionRow.current;
    if (!box || !home) return;
    const hasActions = Boolean(box.querySelector("button, a, [role=button]"));
    const target =
      place === "bar"
        ? barActions.current
        : place === "phone" && hasActions
          ? getPhoneDock()
          : home;
    if (target && box.parentNode !== target) target.appendChild(box);
    setNavBarDocked(navToken.current, target !== home && place === "phone");
    return () => {
      if (box.parentNode !== home) home.appendChild(box);
      setNavBarDocked(navToken.current, false);
    };
    // A new title or back link re-claims the bar (docked reset): dock again under the new claim.
  }, [place, backKey, plain]);
  return (
    <>
      <div className="sticky top-0 z-30 hidden h-0 lg:block" aria-hidden={!collapsed}>
        <div
          inert={!collapsed}
          className={cn(
            "absolute inset-x-0 top-0 flex h-12 items-center justify-center gap-2 border-b border-border bg-background/90 px-40 backdrop-blur-md transition-opacity duration-200 motion-reduce:transition-none",
            collapsed ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          {/* Centred over the page, as an iOS / macOS compact title. */}
          <span className="min-w-0 truncate text-[15px] font-semibold">{plain}</span>
          {refreshing && (
            <Loader2
              className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          )}
          <div ref={barActions} className="absolute inset-y-0 right-3 flex items-center" />
        </div>
      </div>
      <header className={cn("mb-6 lg:mb-8", className)}>
        {breadcrumbs && <Breadcrumbs items={breadcrumbs} className="hidden sm:block" />}
        <div ref={actionRow} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {eyebrow && (
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">{eyebrow}</p>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              {/* The ⓘ follows the title's text inline (InfoTip), so it stays on its last line. */}
              <div className="min-w-0 text-[28px] leading-tight font-bold tracking-tight text-balance break-words lg:text-[30px]">
                <h1 ref={heading} className="inline">
                  {title}
                </h1>
                {description ? (
                  <InfoTip label={plain ?? "這一頁"}>{description}</InfoTip>
                ) : (
                  // A sub-page further down may put its ⓘ here (TabIntro).
                  <span ref={infoSlot} className="contents" />
                )}
              </div>
              {status}
              {refreshing && (
                <Loader2
                  className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
                  aria-label="正在更新"
                />
              )}
            </div>
            {resourceId && <CopyId {...resourceId} />}
          </div>
          {/* Always present: a form further down may put its 儲存 or 下一步 here (SaveBar). */}
          <div ref={actionBox} className="flex shrink-0 items-center gap-1.5">
            {actions}
            <div ref={actionSlot} className="contents" />
          </div>
        </div>
        <div ref={noticeSlot} className="mt-4 empty:hidden" />
      </header>
    </>
  );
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
      className="group mt-1.5 -ml-1 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full px-1 font-mono text-[12px] text-muted-foreground hover:text-foreground"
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

/** One line and at most one action (docs/UI-PATTERNS.md §1e); detail sits behind an ⓘ. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="text-[15px] text-muted-foreground">
        {title}
        {description && <InfoTip label="這裡">{description}</InfoTip>}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Loading skeleton or a load error with retry, for one resource. */
export function DataState({
  status,
  message,
  onRetry,
  rows = 3,
}: {
  status: "loading" | "error";
  message?: string;
  onRetry: () => void;
  rows?: number;
}) {
  if (status === "loading")
    return (
      <output className="grid gap-3" aria-label="正在讀取資料">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-20 rounded-2xl" />
        ))}
      </output>
    );
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-2xl bg-destructive/[0.04] px-6 py-12 text-center"
    >
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
        <CircleAlert className="size-5" />
      </div>
      <p className="font-medium">目前無法顯示資料</p>
      {message && (
        <p className="mt-1 max-w-md text-sm text-pretty text-muted-foreground">{message}</p>
      )}
      <Button variant="outline" className="mt-5 rounded-full" onClick={onRetry}>
        <RefreshCw />
        再試一次
      </Button>
    </div>
  );
}

/** Inline result or error message that stays on the page. */
export function Notice({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const content = (
    <>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </>
  );
  const style = cn(
    "flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm leading-6",
    tone === "info" && "bg-muted text-foreground",
    tone === "success" && "bg-success-soft text-success",
    tone === "warning" && "bg-warning-soft text-warning",
    tone === "error" && "bg-destructive/10 text-destructive",
    className,
  );
  return tone === "error" ? (
    <div role="alert" className={style}>
      {content}
    </div>
  ) : (
    <output className={style}>{content}</output>
  );
}

/** Re-reads the page's data in place (no reload); an icon-only ghost button that spins briefly. */
export function RefreshButton({
  onClick,
  refreshing,
}: {
  onClick: () => void;
  refreshing?: boolean;
}) {
  const [spinning, setSpinning] = useState(false);
  useEffect(() => {
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 700);
    return () => window.clearTimeout(timer);
  }, [spinning]);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="rounded-full text-muted-foreground hover:text-foreground"
      onClick={() => {
        setSpinning(true);
        onClick();
      }}
      aria-label="重新整理"
      title="重新整理"
    >
      <RefreshCw
        className={cn(
          "size-4",
          (spinning || refreshing) && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
    </Button>
  );
}

/**
 * A text action on the nav bar's line (docs/UI-PATTERNS.md §1c): 儲存, 完成, 編輯. A form page
 * puts its submit here (`type="submit"` with `form`), not in a box at the bottom.
 */
export function NavButton({
  children,
  tour,
  onClick,
  type = "button",
  form,
  busy,
  disabled,
  strong = true,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  tour?: string;
  /** The form's id, for a submit outside the form element. */
  form?: string;
  busy?: boolean;
  disabled?: boolean;
  /** The confirming action (儲存, 完成) is bold; 取消 and 編輯 are not. */
  strong?: boolean;
}) {
  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled || busy}
      data-tour={tour}
      className={cn(
        "-mr-2 inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[17px] text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground/60",
        strong && "font-semibold",
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}
