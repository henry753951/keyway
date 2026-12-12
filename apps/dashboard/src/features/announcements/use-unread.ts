import { useQuery } from "@tanstack/react-query";
import { announcementKeys, getUnreadAnnouncements } from "./client";

/**
 * The 公告 badge: unread announcements, re-read every two minutes while visible, on focus, and
 * whenever a push refreshes the bell (its key sits under ["notifications"]).
 */
export function useAnnouncementUnread(enabled = true): number {
  const query = useQuery({
    queryKey: announcementKeys.unread,
    queryFn: ({ signal }) => getUnreadAnnouncements(signal),
    enabled,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
  return query.data ?? 0;
}
