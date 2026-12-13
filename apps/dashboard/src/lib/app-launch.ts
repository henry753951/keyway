import { isStandalone } from "./display-mode";
import { isIos } from "./platform";

export function safariAppHref(
  href: string,
  {
    origin,
    userAgent,
    maxTouchPoints,
    standalone,
  }: {
    origin: string;
    userAgent: string;
    maxTouchPoints: number;
    standalone: boolean;
  },
): string | undefined {
  if (!standalone || !isIos(userAgent, maxTouchPoints)) return;
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin && (url.protocol === "http:" || url.protocol === "https:"))
      return `x-safari-${url.href}`;
  } catch {
    // A malformed address cannot be handed off to Safari.
  }
}

export function currentSafariAppHref(href: string): string | undefined {
  return safariAppHref(href, {
    origin: window.location.origin,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: isStandalone(),
  });
}

/** Launch an app from an action with no anchor, such as a command palette result. */
export function openExternalApp(href: string) {
  const safariHref = currentSafariAppHref(href);
  if (safariHref) window.location.href = safariHref;
  else window.open(href, "_blank", "noopener,noreferrer");
}
