import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useIntentPrefetch } from "../prefetch.js";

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

export function NavigateProvider({
  navigate,
  children,
}: {
  navigate: Navigate;
  children: ReactNode;
}) {
  // One function for the provider's life, calling the latest `navigate`: the shell passes a new
  // one on every render, and every link, crumb and page reading it would re-render with it.
  const latest = useRef(navigate);
  useLayoutEffect(() => {
    latest.current = navigate;
  });
  const stable = useCallback<Navigate>((...args) => latest.current(...args), []);
  return <NavigateContext.Provider value={stable}>{children}</NavigateContext.Provider>;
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

/** An `<a href>` that navigates in the app on a plain click and behaves as a link otherwise. */
export function AppLink({
  href,
  onNavigate,
  back,
  prefetch = true,
  children,
  ...props
}: Omit<React.ComponentProps<"a">, "href"> & {
  href: string;
  /** Instead of the app's router (e.g. a section's own nested-page navigation). */
  onNavigate?: () => void;
  /** A link to a parent page (NavigateOptions.back). */
  back?: boolean;
  /** Load the page ahead on intent (default). Off when `onNavigate` does not open `href`. */
  prefetch?: boolean;
}) {
  const navigate = useNavigate();
  // Tabs, the sidebar and breadcrumbs load their page on intent (press, or a short hover/focus).
  const intent = useIntentPrefetch(prefetch ? href : undefined);
  return (
    <a
      href={href}
      {...props}
      onPointerEnter={(event) => {
        props.onPointerEnter?.(event);
        intent.onPointerEnter(event);
      }}
      onPointerLeave={(event) => {
        props.onPointerLeave?.(event);
        intent.onPointerLeave(event);
      }}
      onPointerDown={(event) => {
        props.onPointerDown?.(event);
        intent.onPointerDown(event);
      }}
      onTouchStart={(event) => {
        props.onTouchStart?.(event);
        intent.onTouchStart(event);
      }}
      onFocus={(event) => {
        props.onFocus?.(event);
        intent.onFocus(event);
      }}
      onBlur={(event) => {
        props.onBlur?.(event);
        intent.onBlur(event);
      }}
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        intent.onKeyDown(event);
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
