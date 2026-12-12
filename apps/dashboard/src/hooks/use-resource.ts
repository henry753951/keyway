import { keepPreviousData, useQuery, type QueryKey } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";

type Resource<T> =
  | { status: "loading" }
  | { status: "ready"; value: T; refreshing: boolean }
  | { status: "error"; message: string; httpStatus?: number };

export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: QueryKey,
  retainPrevious = false,
  /** Security lists: always re-read on open instead of showing data up to 30 s old. */
  alwaysFresh = false,
  /** Re-read on this interval while the tab is visible (React Query pauses hidden tabs). */
  refreshMs?: number,
): [Resource<T>, () => void] {
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => load(signal),
    retryOnMount: false,
    // Stale at once, so returning to the window re-reads too.
    ...(alwaysFresh ? { staleTime: 0, refetchOnWindowFocus: true } : {}),
    ...(refreshMs ? { refetchInterval: refreshMs, refetchIntervalInBackground: false } : {}),
    placeholderData: retainPrevious ? keepPreviousData : undefined,
  });
  const httpStatus = query.error instanceof ApiError ? query.error.status : undefined;
  const denied = httpStatus === 401 || httpStatus === 403;
  const resource: Resource<T> =
    query.data !== undefined && !denied
      ? { status: "ready", value: query.data, refreshing: query.isFetching }
      : query.isError
        ? { status: "error", message: errorMessage(query.error, "資料暫時無法載入。"), httpStatus }
        : { status: "loading" };
  return [
    resource,
    () => {
      void query.refetch();
    },
  ];
}
