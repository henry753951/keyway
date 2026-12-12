import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Crumb } from "@/components/breadcrumbs";
import { setPhoneDock, setPhoneLead } from "@/components/nav-bar-state";
import { AppLink } from "@/lib/navigate";
import { useNavigationMotion } from "@/lib/navigation/history";
import { cn } from "@/lib/utils";

/** What the back link says when the parent's name does not fit (iOS: “Back”). */
export const BACK_FALLBACK = "返回";

/**
 * The phone and tablet nav bar's three parts (docs/UI-PATTERNS.md §2), iOS style:
 *
 * - **Leading**: `‹ parent`; its short name when the full one does not fit beside the title,
 *   then 返回. On a product's own page, the brand. A docked multi-step form's `‹ 上一步`
 *   takes its place (`leading`), so the trailing side keeps only the step's primary action.
 * - **Title**: centred on the whole bar, not in the space the buttons leave; it fades in once the
 *   page's large title has scrolled away.
 * - **Trailing**: the bell and the account menu; on a drill-in page whose title has collapsed,
 *   the page's own actions instead (`docked`, moved here by PageHeader).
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
  docked = false,
  leading = false,
  trailing,
  className,
  ...props
}: {
  back?: Crumb;
  /** The parent's short name (a product's tab-bar label), tried when its name does not fit. */
  shortLabel?: string;
  onBack: () => void;
  /** The leading brand on a product's own page; hidden while the title shows. */
  brand: ReactNode;
  title?: string;
  collapsed: boolean;
  /** The page's actions are in the dock: the trailing buttons step aside. */
  docked?: boolean;
  /** A docked form's ‹ 上一步 is in the leading slot: the back link steps aside. */
  leading?: boolean;
  /** Buttons at the end (bell, account). */
  trailing: ReactNode;
  className?: string;
} & Omit<React.ComponentProps<"header">, "title" | "children">) {
  const bar = useRef<HTMLElement>(null);
  const navigation = useNavigationMotion();
  const titleText = useRef<HTMLSpanElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const label = back?.label ?? "";
  const candidates = [label, ...(shortLabel ? [shortLabel] : [])];
  const [chosen, setChosen] = useState(0);
  const showTitle = collapsed && Boolean(title);
  // The title stays centred and gives way to whatever is wider: the back link or the end.
  const [endWidth, setEndWidth] = useState(0);
  useLayoutEffect(() => {
    const node = end.current;
    if (!node || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => setEndWidth(node.offsetWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = bar.current;
    if (!node || !back) return;
    const check = () => {
      const style = getComputedStyle(node);
      const inner =
        node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const titleWidth = titleText.current?.offsetWidth ?? 0;
      const endWidth = end.current?.offsetWidth ?? 0;
      // Beside a centred title: half the bar less half the title; without one, up to the
      // trailing buttons. The chevron and a little air take 2rem.
      const room = titleWidth > 0 ? inner / 2 - titleWidth / 2 - 8 : inner - endWidth - 8;
      const widths = [...(measure.current?.children ?? [])].map(
        (child) => (child as HTMLElement).offsetWidth,
      );
      const index = widths.findIndex((width) => width + 32 <= room);
      setChosen(index === -1 ? widths.length : index);
    };
    check();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(check);
    observer.observe(node);
    if (titleText.current) observer.observe(titleText.current);
    return () => observer.disconnect();
  }, [back, label, shortLabel, title]);

  return (
    <header ref={bar} {...props} className={cn("relative", className)}>
      <div className="flex h-full min-w-0 flex-1 items-center">
        <div ref={setPhoneLead} className="flex items-center empty:hidden" />
        {leading ? null : back ? (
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
            <span>{candidates[chosen] ?? BACK_FALLBACK}</span>
          </AppLink>
        ) : (
          <div
            className={cn(
              "transition-opacity duration-200 motion-reduce:transition-none",
              showTitle && "pointer-events-none opacity-0",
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
            {candidates.map((text) => (
              <span key={text}>{text}</span>
            ))}
          </span>
        )}
      </div>
      {/* Centred on the bar itself; the 7rem each side keep it clear of the buttons. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-[env(safe-area-inset-top)] bottom-0 left-1/2 flex -translate-x-1/2 items-center transition-opacity duration-200 motion-reduce:transition-none",
          showTitle ? "opacity-100" : "opacity-0",
        )}
        style={{ maxWidth: `calc(100% - ${2 * Math.max(endWidth + 16, 112)}px)` }}
      >
        <span ref={titleText} className="truncate text-[17px] font-semibold">
          {title}
        </span>
      </span>
      <div ref={end} className="flex shrink-0 items-center gap-2">
        <div ref={setPhoneDock} className="flex items-center gap-1 empty:hidden" />
        {!docked && trailing}
      </div>
    </header>
  );
}
