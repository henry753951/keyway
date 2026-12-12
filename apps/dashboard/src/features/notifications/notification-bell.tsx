import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useEffect, useRef, type MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { getUnreadCount } from "./client";
import { NAVIGATE_MESSAGE, followLink, registerNotificationsWorker } from "./push";

export const unreadKey = ["notifications", "unread"] as const;
export const inboxKey = ["notifications", "inbox"] as const;

/** The unread count: re-read every minute while the page is visible, and after a push. */
export function useUnreadCount(): number {
  const query = useQuery({
    queryKey: unreadKey,
    queryFn: ({ signal }) => getUnreadCount(signal),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
  return query.data ?? 0;
}

/**
 * Registers the push service worker once signed in, follows its deep links inside the app,
 * and refreshes the badge when a push arrives while the dashboard is open.
 */
export function useNotificationWorker(navigate: (path: string) => void): void {
  const queryClient = useQueryClient();
  const follow = useRef(navigate);
  useEffect(() => {
    follow.current = navigate;
  });
  useEffect(() => {
    void registerNotificationsWorker();
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (typeof data !== "object" || data === null || !("type" in data)) return;
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      if (
        data.type === NAVIGATE_MESSAGE &&
        "url" in data &&
        typeof data.url === "string" &&
        data.url.startsWith("/") &&
        !data.url.startsWith("//")
      )
        followLink(data.url, follow.current);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [queryClient]);
}

/** The bell: opens the inbox; a dot with the count while something is unread. */
export function NotificationBell({
  onOpen,
  current,
  className,
}: {
  onOpen: () => void;
  current: boolean;
  className?: string;
}) {
  const unread = useUnreadCount();
  function click(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen();
  }
  return (
    <a
      href="/notifications"
      onClick={click}
      aria-current={current ? "page" : undefined}
      aria-label={unread ? `通知，${unread} 則未讀` : "通知"}

      className={cn(
        "relative grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:text-foreground",
        className,
      )}
    >
      <Bell className="size-5" aria-hidden />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute top-1 right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10.5px] leading-none font-semibold text-primary-foreground tabular-nums"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </a>
  );
}
