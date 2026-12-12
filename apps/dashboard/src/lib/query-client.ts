import { QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export const SESSION_EXPIRED = "keyway:session-expired";

function status(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : undefined;
}

/**
 * Codes a 401 can carry while the central session is still fine: a wrong sign-in code, an
 * expired second step or a rejected Passkey during sign-in. Only these stay local to the form.
 */
const signInFailures = new Set([
  "invalid_code",
  "mfa_expired",
  "invalid_credential",
  "too_many_attempts",
]);

/**
 * The central session has really ended (expired, signed out elsewhere, revoked or the account
 * disabled). Not a 403 such as recent_login_required, not a 5xx and not a lost connection.
 */
export function isSessionEnded(error: unknown): boolean {
  if (status(error) !== 401) return false;
  const code =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return !(typeof code === "string" && signInFailures.has(code));
}

/**
 * One way out for every ended session, whether a query or a direct action found it: drop all
 * private data held in memory and let the app return to sign-in.
 */
export function expireSession(): void {
  queryClient.cancelQueries().catch(() => undefined);
  queryClient.clear();
  window.dispatchEvent(new Event(SESSION_EXPIRED));
}

/** Private, memory-only data for the current signed-in browser session. */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError(error, query) {
      const httpStatus = status(error);
      if (isSessionEnded(error)) expireSession();
      else if (query.state.data !== undefined && httpStatus !== 403 && httpStatus !== 401) {
        toast.error("更新暫時失敗，仍顯示上次取得的資料。請稍後重新整理。", {
          id: "background-refresh-failed",
        });
      }
    },
  }),
  defaultOptions: {
    queries: {
      // Pages stay in memory for the session (never persisted): a page seen before shows its last
      // content at once and refreshes in place.
      staleTime: 30_000,
      gcTime: 60 * 60_000,
      retry: (attempt, error) =>
        attempt < 1 && (status(error) === 0 || (status(error) ?? 0) >= 500),
    },
  },
});
