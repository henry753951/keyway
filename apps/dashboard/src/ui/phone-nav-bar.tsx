import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Crumb } from "./breadcrumbs.js";
import { InfoTip } from "./info-tip.js";
import { setNavActionsSlot, type NavInfo } from "./nav-bar-state.js";
import { type } from "./tokens.js";
import { AppLink } from "./navigation/link.js";
import { useNavigationMotion } from "./navigation/history.js";
import { cn } from "./lib/utils.js";

/** What the back link says when the parent's name does not fit (iOS: “Back”). */
export const BACK_FALLBACK = "返回";

/** The back link's chrome around its label: chevron, gap and padding. Alone, just the chevron. */
const BACK_CHROME = 38;
const BACK_CHEVRON = 36;

export type TitlePlacement = {
  /** Which leading candidate is shown; `leading.length - 1` is the last one (‹ alone). */
  chosen: number;
  /** The title's left edge when it is not centred; null when centred on the bar. */
  left: number | null;
  maxWidth: number;
};

/**
 * Where the title and the back link go in the top bar (DESIGN.md §7, iOS). `leading` is the
 * leading item's width per candidate, widest first: the full name, a short one, 返回, then ‹ alone.
 *
 * The title is centred whenever some candidate leaves it room on both sides (the sides are equal,
 * so the back link must shrink before the title loses its centre). Otherwise it starts after the
 * first candidate that leaves it `minTitle` px, and truncates; the title is never squeezed to a
 * fragment while a long back label keeps its full width.
 */
export function placeTitle({
  inner,
  padLeft,
  leading,
  trailing,
  title,
  minTitle = 96,
}: {
  inner: number;
  padLeft: number;
  leading: number[];
  trailing: number;
  title: number;
  minTitle?: number;
}): TitlePlacement {
  const last = leading.length - 1;
  if (title <= 0) {
    // No title to place: the widest back link that clears the trailing buttons.
    const chosen = leading.findIndex((width) => width + 16 + trailing <= inner);
    const index = chosen === -1 ? last : chosen;
    return {
      chosen: index,
      left: null,
      maxWidth: Math.max(0, inner - leading[index]! - trailing - 16),
    };
  }
  for (let i = 0; i <= last; i++) {
    const side = Math.max(leading[i]!, trailing) + 8;
    if (title <= inner - 2 * side)
      return { chosen: i, left: null, maxWidth: Math.max(0, inner - 2 * side) };
  }
  const want = Math.min(title, minTitle);
  for (let i = 0; i <= last; i++) {
    const width = leading[i]!;
    if (width + 8 + want + trailing + 8 <= inner)
      return {
        chosen: i,
        left: padLeft + width + 8,
        maxWidth: Math.max(0, inner - width - trailing - 16),
      };
  }
  const width = leading[last]!;
  return {
    chosen: last,
    left: padLeft + width + 8,
    maxWidth: Math.max(0, inner - width - trailing - 16),
  };
}

/**
 * The phone and tablet nav bar's three parts (docs/UI-PATTERNS.md §2), iOS style:
 *
 * - **Leading**: `‹ parent`; its short name when the full one does not fit beside the title,
 *   then 返回. On a product's own page, the brand.
 * - **Title**: centred on the whole bar, not in the space the buttons leave; it fades in once the
 *   page's large title has scrolled away.
 * - **Trailing**: the page's actions (＋, ⋯) and the bell. The account menu joins them from the
 *   tablet breakpoint up; on a phone the 個人 tab is the way to the account, so the bar is not
 *   crowded (DESIGN.md §7).
 *
 * The back link's room is decided as if the title were showing, so the label does not change
 * while the page scrolls.
 */
export function PhoneNavBar({
  back,
  shortLabel,
  onBack,
  brand,
  title,
  collapsed,
  pinned = false,
  info,
  trailing,
  account,
  className,
  ...props
}: {
  back?: Crumb;
  /** The parent's short name (a product's tab-bar label), tried when its name does not fit. */
  shortLabel?: string;
  onBack: () => void;
  /** The leading brand on a product's own page; only its mark beside a pinned title. */
  brand: ReactNode;
  title?: string;
  collapsed: boolean;
  /** The page keeps its title here from the first frame (`phoneTitle="bar"`). */
  pinned?: boolean;
  /** With `pinned`: the page's ⓘ, after the title. */
  info?: NavInfo;
  /** Buttons at the end (the bell). */
  trailing: ReactNode;
  /** The account menu: last, and only from the tablet breakpoint (`md`) up. */
  account?: ReactNode;
  className?: string;
} & Omit<React.ComponentProps<"header">, "title" | "children">) {
  const bar = useRef<HTMLElement>(null);
  const navigation = useNavigationMotion();
  const end = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const label = back?.label ?? "";
  // The back link's label, from the full name down to 返回; past the last one, ‹ alone.
  const candidates = [label, ...(shortLabel ? [shortLabel] : []), BACK_FALLBACK];
  // A pinned page's actions (新增, 儲存) join the trailing buttons.
  const actionSlot = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    setNavActionsSlot(actionSlot.current);
    return () => setNavActionsSlot(null);
  }, []);
  const start = useRef<HTMLDivElement>(null);
  const titleMeasure = useRef<HTMLSpanElement>(null);
  // The title is centred on the bar when it fits between the two sides (iOS); otherwise it starts
  // after the leading item and truncates, and the back link gives way first (`placeTitle`).
  const [layout, setLayout] = useState<TitlePlacement>({ chosen: 0, left: null, maxWidth: 0 });
  const showTitle = (collapsed || pinned) && Boolean(title);
  const hasBack = Boolean(back);
  const hasInfo = Boolean(info);

  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    const measureBar = () => {
      const style = getComputedStyle(node);
      const padLeft = parseFloat(style.paddingLeft);
      const inner = node.clientWidth - padLeft - parseFloat(style.paddingRight);
      const trailing = end.current?.offsetWidth ?? 0;
      // The title is measured at its natural width, never as truncated, so the back link's
      // choice does not depend on how much the title was squeezed last time.
      const natural = (titleMeasure.current?.offsetWidth ?? 0) + (hasInfo ? 22 : 0);
      let leading: number[];
      if (hasBack) {
        const texts = [...(measure.current?.children ?? [])].map(
          (child) => (child as HTMLElement).offsetWidth,
        );
        leading = [...texts.map((width) => width + BACK_CHROME), BACK_CHEVRON];
      } else {
        // A pinned title keeps the brand's mark beside it; a scrolled-in title covers the brand.
        const brand = pinned ? (start.current?.firstElementChild as HTMLElement | null) : null;
        leading = [brand?.offsetWidth ?? 0];
      }
      const next = placeTitle({ inner, padLeft, leading, trailing, title: natural });
      // The same place keeps the same state: a re-render must not measure itself into a loop.
      setLayout((current) =>
        current.chosen === next.chosen &&
        current.left === next.left &&
        current.maxWidth === next.maxWidth
          ? current
          : next,
      );
    };
    measureBar();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measureBar);
    observer.observe(node);
    if (end.current) observer.observe(end.current);
    if (start.current) observer.observe(start.current);
    if (titleMeasure.current) observer.observe(titleMeasure.current);
    if (measure.current) observer.observe(measure.current);
    return () => observer.disconnect();
    // Values, not objects: a parent passes a new `back` or `info` element on every render.
  }, [hasBack, pinned, title, hasInfo, label, shortLabel]);

  return (
    <header ref={bar} {...props} className={cn("relative", className)}>
      <div ref={start} className="flex h-full min-w-0 flex-1 items-center">
        {back ? (
          <AppLink
            key={`back-${back.href}`}
            href={back.href}
            onNavigate={back.onNavigate ?? onBack}
            aria-label={`返回${back.label}`}
            className={cn(
              "-ml-2 flex h-10 min-w-0 shrink-0 items-center gap-0.5 rounded-full pr-2 pl-1 text-[17px] whitespace-nowrap text-primary hover:bg-accent",
              // The system already moved it during a swipe back: no second entrance.
              navigation.animate &&
                "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2",
            )}
          >
            <ChevronLeft className="size-6 shrink-0" strokeWidth={2.25} aria-hidden />
            {layout.chosen < candidates.length && <span>{candidates[layout.chosen]}</span>}
          </AppLink>
        ) : (
          <div
            className={cn(
              "transition-opacity duration-200 motion-reduce:transition-none",
              // A pinned title is there from the first frame: the brand keeps its mark and
              // gives the title the room of its name. A title shown on scroll covers it.
              pinned
                ? showTitle && "[&_[data-brand-text]]:hidden"
                : showTitle && "pointer-events-none opacity-0",
            )}
          >
            {brand}
          </div>
        )}
        {back && (
          <span
            ref={measure}
            aria-hidden
            className="invisible absolute top-0 left-0 flex text-[17px] whitespace-nowrap"
          >
            {candidates.map((text, index) => (
              <span key={index}>{text}</span>
            ))}
          </span>
        )}
      </div>
      {/* The title (see `place`). The page's h1 names the page for screen readers; only the ⓘ
          here is for them too. */}
      <span
        aria-hidden
        ref={titleMeasure}
        className={cn("invisible absolute top-0 left-0 whitespace-nowrap", type.barTitle)}
      >
        {title}
      </span>
      <span
        style={
          layout.left === null
            ? { maxWidth: layout.maxWidth }
            : { left: layout.left, translate: "none", maxWidth: layout.maxWidth }
        }
        className={cn(
          "pointer-events-none absolute top-[env(safe-area-inset-top)] bottom-0 left-1/2 flex -translate-x-1/2 items-center transition-opacity duration-200 motion-reduce:transition-none",
          showTitle ? "opacity-100" : "opacity-0",
          pinned && "transition-none",
        )}
      >
        {/* Baselines, not boxes, line up: the ⓘ's span centres it on the title's text. */}
        <span className={cn("flex min-w-0 items-baseline", type.barTitle)}>
          <span aria-hidden className="truncate">
            {title}
          </span>
          {pinned && info && (
            <span className="pointer-events-auto shrink-0">
              <InfoTip label={info.label}>{info.content}</InfoTip>
            </span>
          )}
        </span>
      </span>
      <div ref={end} className="flex shrink-0 items-center gap-2">
        <span ref={actionSlot} className="-mr-1 flex items-center empty:hidden" />
        {trailing}
        {account ? <div className="hidden items-center md:flex">{account}</div> : null}
      </div>
    </header>
  );
}
