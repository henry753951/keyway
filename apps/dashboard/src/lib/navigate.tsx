import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createIntentGate } from "@/lib/pending";

/**
 * In-app navigation for shared components (breadcrumbs, tabs, the command palette): the
 * dashboard provides its router here, so a component only needs an href. Without a provider
 * (tests, isolated renders) a link is an ordinary page load.
 */
export type NavigateOptions = {
  /**
   * Toward a parent (‹, a breadcrumb): when the previous history entry is that page, it pops
   * back to it (its scroll position, a back transition) instead of opening it again.
   */
  back?: boolean;
};
export type Navigate = (href: string, options?: NavigateOptions) => void;

const NavigateContext = createContext<Navigate>((href) => window.location.assign(href));

/**
 * Loads a destination's reads and code before the press. The app provides it; without it a link
 * prefetches nothing.
 */
export type Prefetch = (href: string) => void;
const PrefetchContext = createContext<Prefetch | null>(null);

export function NavigateProvider({
  navigate,
  prefetch,
  children,
}: {
  navigate: Navigate;
  prefetch?: Prefetch;
  children: ReactNode;
}) {
  const value = useMemo(() => prefetch ?? null, [prefetch]);
  return (
    <NavigateContext.Provider value={navigate}>
      <PrefetchContext.Provider value={value}>{children}</PrefetchContext.Provider>
    </NavigateContext.Provider>
  );
}

export const useNavigate = () => useContext(NavigateContext);

/** A plain left click stays in the app; a new tab, a copied link or a download is the browser's. */
export function isPlainClick(event: MouseEvent<HTMLElement>): boolean {
  return !(
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.defaultPrevented
  );
}

/**
 * Intent-based prefetch for one link (docs/UI-PATTERNS: loading like an app): a press loads the
 * destination at once; a hover or keyboard focus that lasts 80 ms does it earlier. Once per
 * intent: leaving and coming back is a new intent (the loader dedupes it).
 */
export function useIntentPrefetch(href: string) {
  const prefetch = useContext(PrefetchContext);
  const gate = useRef<ReturnType<typeof createIntentGate> | null>(null);
  useEffect(() => {
    if (!prefetch) return;
    const own = createIntentGate(() => prefetch(href));
    gate.current = own;
    return () => {
      own.dispose();
      gate.current = null;
    };
  }, [prefetch, href]);
  if (!prefetch) return {};
  return {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") gate.current?.hover();
    },
    onPointerLeave: () => gate.current?.leave(),
    onPointerDown: () => gate.current?.press(),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) gate.current?.hover();
    },
    onBlur: () => gate.current?.leave(),
  };
}

/** An `<a href>` that navigates in the app on a plain click and behaves as a link otherwise. */
export function AppLink({
  href,
  onNavigate,
  back,
  children,
  ...props
}: Omit<React.ComponentProps<"a">, "href"> & {
  href: string;
  /** Instead of the app's router (e.g. a section's own nested-page navigation). */
  onNavigate?: () => void;
  /** A link to a parent page (NavigateOptions.back). */
  back?: boolean;
}) {
  const navigate = useNavigate();
  const intent = useIntentPrefetch(href);
  return (
    <a
      href={href}
      {...props}
      {...intent}
      onPointerDown={(event) => {
        intent.onPointerDown?.();
        props.onPointerDown?.(event);
      }}
      onClick={(event) => {
        props.onClick?.(event);
        if (!isPlainClick(event)) return;
        event.preventDefault();
        if (onNavigate) onNavigate();
        else navigate(href, { back });
      }}
    >
      {children}
    </a>
  );
}
