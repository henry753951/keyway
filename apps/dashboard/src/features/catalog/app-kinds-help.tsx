import { ChevronLeft, ChevronRight } from "lucide-react";
import { animate, m, useMotionValue, useReducedMotion, type PanInfo } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { InfoTip } from "@/components/info-tip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { help, type HelpPage } from "./app-kinds";

/** The pages' spring: quick, no bounce, carrying the finger's speed. */
const SPRING = { type: "spring", stiffness: 420, damping: 44, mass: 0.9 } as const;
/** A flick this fast (px/s) turns the page whatever the distance. */
const FLICK = 450;

/**
 * 說明: only what 新增應用 leaves open (app-kinds.ts `help`), a page each. The pages sit side by
 * side and move as one: a finger drags them (the axis locks, so the sheet still scrolls), a flick
 * or a drag past a third turns the page. The arrows, the dots and ← → also turn pages. Every page
 * stays rendered, so a fast swipe never shows a blank one. Reduced motion changes pages at once.
 */
export function AppKindsHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        surface="adaptive"
        showCloseButton
        className="gap-0 overflow-hidden p-0 sm:max-w-[34rem]"
      >
        {/* Remounted on every opening, so it starts from the first page. */}
        <HelpPages pages={help} />
      </DialogContent>
    </Dialog>
  );
}

function HelpPages({ pages }: { pages: HelpPage[] }) {
  const reduced = Boolean(useReducedMotion());
  const last = pages.length - 1;
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const x = useMotionValue(0);
  const [index, setIndex] = useState(0);
  const at = useRef(0);
  /** The keyboard handler is attached once; it reaches the current `go` through this ref. */
  const turn = useRef<(page: number) => void>(() => undefined);
  const settling = useRef<ReturnType<typeof animate> | null>(null);
  const dragged = useRef(false);

  // The page width; a resize keeps the current page in place.
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => {
      const next = node.clientWidth;
      setWidth(next);
      x.set(-at.current * next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [x]);

  function go(target: number, velocity = 0) {
    const next = Math.max(0, Math.min(last, target));
    at.current = next;
    setIndex(next);
    settling.current?.stop();
    if (reduced || !width) x.set(-next * width);
    else settling.current = animate(x, -next * width, { ...SPRING, velocity });
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 0);
    if (!width) return;
    const from = at.current;
    const moved = -x.get() / width - from;
    const step =
      Math.abs(info.velocity.x) > FLICK
        ? -Math.sign(info.velocity.x)
        : Math.abs(moved) > 1 / 3
          ? Math.sign(moved)
          : 0;
    go(from + step, info.velocity.x);
  }

  useEffect(() => {
    turn.current = go;
  });
  // ← → Home End turn pages wherever the focus is in this dialog; a field keeps its own keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      if ((event.target as Element | null)?.closest?.("input, textarea, [role=menu]")) return;
      const target =
        event.key === "ArrowRight"
          ? at.current + 1
          : event.key === "ArrowLeft"
            ? at.current - 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? last
                : null;
      if (target === null) return;
      event.preventDefault();
      turn.current(target);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [last]);

  return (
    <div>
      <div className="px-5 pt-5 pb-1 sm:px-6">
        {/* The grab handle on phones, where this is a bottom sheet. */}
        <span
          aria-hidden
          className="mx-auto -mt-2 mb-2 block h-1 w-10 rounded-full bg-muted sm:hidden"
        />
        <DialogTitle className="pr-8 text-[19px] font-semibold">說明</DialogTitle>
        <DialogDescription className="sr-only">
          {pages.map((page) => page.title).join("、")}
          {last > 0 && "：左右滑動或用方向鍵切換。"}
        </DialogDescription>
      </div>

      <section
        ref={viewport}
        className="overflow-x-clip"
        aria-roledescription="輪播"
        aria-label="說明的內容"
      >
        <m.div
          className="flex items-start touch-pan-y"
          style={{ x }}
          drag="x"
          dragDirectionLock
          dragMomentum={false}
          dragConstraints={{ left: -last * width, right: 0 }}
          dragElastic={0.18}
          onDragEnd={onDragEnd}
          onClickCapture={(event) => {
            if (!dragged.current) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {pages.map((page, position) => (
            <section
              key={page.id}
              aria-roledescription="投影片"
              aria-label={`第 ${position + 1} 頁，共 ${last + 1} 頁`}
              aria-hidden={position !== index}
              className="w-full shrink-0 px-5 pt-4 pb-6 sm:px-6"
            >
              <h3 className="text-[17px] font-semibold">
                {page.title}
                <InfoTip label={page.title}>{page.info}</InfoTip>
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-pretty">{page.line}</p>
            </section>
          ))}
        </m.div>
      </section>

      {last > 0 && (
        <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-4">
          <button
            type="button"
            onClick={() => go(index - 1)}
            disabled={index === 0}
            aria-label="上一頁"
            className="grid size-10 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-inset disabled:opacity-30 [&_svg]:size-5"
          >
            <ChevronLeft aria-hidden />
          </button>
          <div className="flex items-center gap-2">
            {pages.map((page, position) => (
              <button
                key={page.id}
                type="button"
                onClick={() => go(position)}
                aria-label={`第 ${position + 1} 頁`}
                aria-current={position === index}
                className="grid size-6 place-items-center focus-inset"
              >
                <span
                  className={cn(
                    "h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none",
                    position === index ? "w-5 bg-foreground/70" : "w-1.5 bg-muted-foreground/40",
                  )}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(index + 1)}
            disabled={index === last}
            aria-label="下一頁"
            className="grid size-10 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-inset disabled:opacity-30 [&_svg]:size-5"
          >
            <ChevronRight aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
