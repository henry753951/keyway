import { CircleAlert, Loader2 } from "lucide-react";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "./lib/utils.js";
import {
  createPendingGate,
  LOADING_DELAY_MS,
  LOADING_MIN_MS,
  placeholderVisible,
  type PendingGate,
  type PendingPhase,
} from "./lib/pending.js";
import { clampRows } from "./skeleton.js";
import { InSection, RowFade } from "./lib/group-context.js";

export {
  INTENT_HOVER_MS,
  LOADING_DELAY_MS,
  LOADING_MIN_MS,
  type PendingPhase,
} from "./lib/pending.js";

/*
 * Loading like an app (DESIGN.md §6.1):
 *
 * - A page seen before shows its last content at once (the app's in-memory cache) and refreshes
 *   in place; nothing here shows for that.
 * - A cold load shows the page's real frame (header, toolbar) at once, and its body's
 *   placeholder only if the load takes longer than LOADING_DELAY_MS. A placeholder that appeared
 *   stays at least LOADING_MIN_MS, then the content fades in over it.
 * - Sign-in and ceremony screens never get a list placeholder: `PendingIndicator`.
 */

/**
 * The placeholder phase for a pending load: `waiting` (show nothing yet), `shown`, `holding`
 * (done, but the placeholder stays its minimum) or `idle`. Starts `idle` on the server and on
 * the first client render, so server HTML never carries a placeholder.
 */
export function usePendingPhase(
  pending: boolean,
  {
    delay = LOADING_DELAY_MS,
    minimum = LOADING_MIN_MS,
    shownSince,
  }: { delay?: number; minimum?: number; shownSince?: number } = {},
): PendingPhase {
  // A placeholder handed over (shownSince) is on screen from the first render, never re-delayed.
  const handed = useRef(shownSince).current;
  const [phase, setPhase] = useState<PendingPhase>(handed === undefined ? "idle" : "shown");
  const gate = useRef<PendingGate | null>(null);
  useEffect(() => {
    const own = createPendingGate({ delay, minimum, onChange: setPhase, shownSince: handed });
    gate.current = own;
    return () => {
      own.dispose();
      gate.current = null;
      setPhase("idle");
    };
  }, [delay, minimum]);
  useEffect(() => {
    gate.current?.set(pending);
  }, [pending, delay, minimum]);
  return phase;
}

/** Whether a placeholder (or an indicator) for `pending` should be on screen now. */
export function useDelayedPending(
  pending: boolean,
  options?: { delay?: number; minimum?: number },
) {
  return placeholderVisible(usePendingPhase(pending, options));
}

/**
 * PageState's timing for a page whose loading and ready states are different components (a
 * loading frame, then a layout that draws its own header), so one PageState cannot span both:
 *
 *   const swap = useContentSwap(!user);
 *   if (!user || swap.hold) return <><PageHeader …/><PageState status="loading" skeleton={…} /></>;
 *   return <div className={swap.fade}><SectionLayout …/></div>;
 *
 * `hold`: keep showing the loading state (its placeholder has not had LOADING_MIN_MS yet).
 * `fade`: the class for the ready content's wrapper, set only when a placeholder showed.
 */
export function useContentSwap(pending: boolean): { hold: boolean; fade: string | undefined } {
  const phase = usePendingPhase(pending);
  const [replaced, setReplaced] = useState(false);
  if (placeholderVisible(phase) && !replaced) setReplaced(true);
  return {
    hold: phase === "holding",
    fade: replaced && !pending && phase === "idle" ? "hsl-fade" : undefined,
  };
}

/** Last known counts, in memory for this page load only (never stored: DESIGN.md §6.1). */
const counts = new Map<string, number>();

/**
 * How many placeholder rows to draw: `count` when known (it is remembered), else the count last
 * seen under `key` in this session, else `fallback`.
 */
export function useRememberedCount(key: string, count: number | undefined, fallback = 3) {
  if (count !== undefined) counts.set(key, count);
  return clampRows(count ?? counts.get(key) ?? fallback);
}

export type PageStatus = "loading" | "error" | "ready";

/**
 * A page body's state: the content when ready; while a cold load is pending, nothing for
 * LOADING_DELAY_MS and then `skeleton` (shaped like this page's body) for at least
 * LOADING_MIN_MS; on error, one row with what happened and 再試一次 (DESIGN.md §6, level 3).
 *
 *   <PageHeader title="Passkey" />                       // the real frame, not inside
 *   <PageState status={r.status} message={…} onRetry={retry}
 *     skeleton={<ListSkeleton rows={useRememberedCount("passkeys", n)} variant="navigation" />}>
 *     {r.status === "ready" && <Passkeys list={r.value} />}
 *   </PageState>
 *
 * Children render only when `status` is "ready" (pass them conditionally). Data already in the
 * cache is "ready" on the first render: no placeholder, no fade.
 *
 * Inside a Section (part of a group loads on its own), the same rules hold with rows: the
 * group's caption and surface stay, `skeleton` is `RowSkeleton`s, the children are rows, and
 * each row fades itself (a group's `ul` can hold nothing but rows).
 *
 *   <Section caption="成員">
 *     <PageState status={…} skeleton={<RowSkeleton leading="avatar" />}>{rows}</PageState>
 *   </Section>
 */
export function PageState({
  status,
  skeleton,
  message,
  onRetry,
  label = "正在讀取",
  children,
  className,
}: {
  status: PageStatus;
  /** This page's body as a placeholder: `ListSkeleton`, `StatSkeleton`, `DetailHeaderSkeleton`… */
  skeleton: ReactNode;
  /** The error line; defaults to a plain one. */
  message?: string;
  /** Offered on error. Omit only when the page recovers on its own. */
  onRetry?: () => void;
  /** Read by screen readers while loading. */
  label?: string;
  children?: ReactNode;
  className?: string;
}) {
  // A page whose code was still downloading had its placeholder on screen (DelayedFallback):
  // this one takes over at once, keeps the minimum from when that one appeared, and fades.
  const [handoff] = useState(fallbackShownSince);
  const phase = usePendingPhase(status === "loading", { shownSince: handoff });
  const inGroup = useContext(InSection);
  // Content that replaces a placeholder fades in; content that was there at once does not.
  const [replaced, setReplaced] = useState(handoff !== undefined);
  const showing = placeholderVisible(phase);
  if (showing && !replaced) setReplaced(true);
  if (inGroup) {
    if (status === "error") return <LoadError message={message} onRetry={onRetry} row />;
    if (status === "loading" || showing)
      return (
        <>
          <li aria-busy="true" className="sr-only">
            <output>{label}</output>
          </li>
          {showing && <RowFade.Provider value>{skeleton}</RowFade.Provider>}
        </>
      );
    return <RowFade.Provider value={replaced}>{children}</RowFade.Provider>;
  }
  if (status === "error") return <LoadError message={message} onRetry={onRetry} />;
  if (status === "loading" || showing)
    return (
      <div aria-busy="true" className={cn("relative", className)}>
        <output className="sr-only">{label}</output>
        {showing && <div className="hsl-fade">{skeleton}</div>}
      </div>
    );
  return <div className={cn(replaced && "hsl-fade", className)}>{children}</div>;
}

/**
 * A load that failed (§6 level 3): one line in the content area and one action. `row`: a row
 * inside a group (the group already draws the surface).
 */
export function LoadError({
  message,
  onRetry,
  row = false,
}: {
  message?: string;
  onRetry?: () => void;
  row?: boolean;
}) {
  const Item = row ? "li" : "div";
  return (
    <Item
      role="alert"
      className={cn(
        "flex min-h-12 items-center gap-3 px-4 py-2.5",
        !row && "bg-card group-surface",
      )}
    >
      <CircleAlert className="size-[18px] shrink-0 text-destructive" aria-hidden />
      <p className="min-w-0 flex-1 text-[15px] leading-[1.35]">
        {message ?? "目前無法讀取，請稍後再試。"}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="-mr-2 inline-flex min-h-10 shrink-0 items-center rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-inset focus-visible:bg-muted"
        >
          再試一次
        </button>
      )}
    </Item>
  );
}

/**
 * The only loading mark on sign-in, SSO and ceremony screens (and in buttons): a small spinner
 * in a space that is always reserved, so nothing moves. It appears only when `pending` lasts
 * past LOADING_DELAY_MS, and stays at least LOADING_MIN_MS.
 */
export function PendingIndicator({
  pending,
  label = "處理中",
  className,
}: {
  pending: boolean;
  label?: string;
  className?: string;
}) {
  const visible = useDelayedPending(pending);
  return (
    <span className={cn("inline-grid size-4 shrink-0 place-items-center", className)}>
      {visible && (
        <output aria-label={label} className="contents">
          <Loader2
            aria-hidden
            className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        </output>
      )}
    </span>
  );
}

/**
 * A button's or a row's spinner (DESIGN.md §6.1, §8): only when `pending` lasts past
 * LOADING_DELAY_MS, then for at least LOADING_MIN_MS, so a fast action never flashes one. Until
 * then the spot shows `fallback` (the button's own icon) or nothing. Still under reduced motion.
 * Sized by its container (a `Button` sizes its icons); pass `size-4` elsewhere.
 * `Button`'s `pending` uses it; use it directly only for a control that is not a `Button`.
 */
export function DelayedSpinner({
  pending,
  fallback = null,
  label,
  className,
}: {
  pending: boolean;
  fallback?: ReactNode;
  /** Announced when the spinner shows; omit when the control already says it is busy. */
  label?: string;
  className?: string;
}) {
  if (!useDelayedPending(pending)) return fallback;
  return (
    <Loader2
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      data-slot="spinner"
      className={cn("shrink-0 animate-spin motion-reduce:animate-none", className)}
    />
  );
}

/** Suspense placeholders on screen now, with when each appeared (client only). */
const fallbacks = new Set<{ at: number }>();

/** When the oldest visible Suspense placeholder appeared, if one is on screen. */
function fallbackShownSince(): number | undefined {
  let since: number | undefined;
  for (const shown of fallbacks) since = since === undefined ? shown.at : Math.min(since, shown.at);
  return since;
}

/**
 * A Suspense fallback (a page's code still downloading) that shows `children` only after
 * LOADING_DELAY_MS. Suspense removes a fallback as soon as the code arrives; a `PageState` that
 * mounts while it is on screen (the page that arrived) takes over: its own placeholder at once if
 * the data is still loading (no blank gap), the minimum counted from the fallback's, then a fade.
 */
export function DelayedFallback({ children }: { children: ReactNode }) {
  const visible = useDelayedPending(true, { minimum: 0 });
  useEffect(() => {
    if (!visible) return;
    const shown = { at: Date.now() };
    fallbacks.add(shown);
    return () => void fallbacks.delete(shown);
  }, [visible]);
  return <div aria-busy="true">{visible && <div className="hsl-fade">{children}</div>}</div>;
}
