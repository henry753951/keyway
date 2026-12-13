import type { ComponentProps, MouseEvent } from "react";
import { NavigationRow } from "@/ui/list";
import { isPlainClick } from "@/ui/navigation/link";
import { currentSafariAppHref } from "@/lib/app-launch";

function handOffToSafari(event: MouseEvent<HTMLElement>, anchor: HTMLAnchorElement) {
  if (!isPlainClick(event)) return;
  const href = currentSafariAppHref(anchor.href);
  if (!href) return;
  event.preventDefault();
  window.location.href = href;
}

export function AppLaunchLink({
  href,
  children,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  return (
    <a
      {...props}
      href={href}
      data-app-launch=""
      onClick={(event) => {
        onClick?.(event);
        handOffToSafari(event, event.currentTarget);
      }}
    >
      {children}
    </a>
  );
}

export function AppLaunchRow({
  sameTab,
  ...props
}: Omit<
  ComponentProps<typeof NavigationRow>,
  "href" | "as" | "onClick" | "onNavigate" | "external"
> & {
  href: string;
  sameTab?: boolean;
}) {
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- the native anchor inside owns pointer and keyboard activation
    <li
      data-app-launch-row=""
      onClick={(event) => {
        // The shared row handles text selection first and keeps its native new-tab link.
        const anchor = event.target instanceof Element && event.target.closest("a[href]");
        if (anchor instanceof HTMLAnchorElement && event.currentTarget.contains(anchor))
          handOffToSafari(event, anchor);
      }}
    >
      <NavigationRow
        {...props}
        as="div"
        external={!sameTab}
        onNavigate={
          sameTab
            ? () => window.location.assign(currentSafariAppHref(props.href) ?? props.href)
            : undefined
        }
      />
    </li>
  );
}
