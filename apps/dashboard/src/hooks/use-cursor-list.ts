import {
  infiniteQueryOptions,
  keepPreviousData,
  useInfiniteQuery,
  type QueryKey,
} from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";

/** A list the API pages backwards by cursor; pages stay in the session cache together. */
export type CursorList<TPage, TItem> = {
  queryKey: QueryKey;
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<TPage>;
  /** The cursor after this page, or null at the end. */
  nextCursor: (page: TPage) => string | null;
  items: (page: TPage) => TItem[];
};

export function cursorListOptions<TPage, TItem>(list: CursorList<TPage, TItem>) {
  return infiniteQueryOptions({
    queryKey: list.queryKey,
    queryFn: ({ pageParam, signal }) => list.fetchPage(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: TPage) => list.nextCursor(page) ?? undefined,
  });
}

const noItems: never[] = [];

export type NextPageState = {
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
};

/**
 * Whether the next page should be requested now: never past the end, never beside another
 * read of the same list (one in flight), and after a failure only on an explicit retry.
 */
export function shouldLoadNextPage(state: NextPageState, retry = false): boolean {
  if (!state.hasNextPage || state.isFetching || state.isFetchingNextPage) return false;
  return retry || !state.isFetchNextPageError;
}

export type MoreStatus = "idle" | "loading" | "error";

/** One flattened array per set of pages, so the rows keep their identity between renders. */
const flattened = new WeakMap<readonly unknown[], unknown[]>();
function flatten<TPage, TItem>(pages: readonly TPage[], items: (page: TPage) => TItem[]): TItem[] {
  let rows = flattened.get(pages) as TItem[] | undefined;
  if (!rows) {
    rows = pages.flatMap(items);
    flattened.set(pages, rows);
  }
  return rows;
}

/**
 * A cursor list that grows as the reader nears its end. A new key (search, filter) starts
 * again from the first page; answers for the old key never reach the new list.
 */
export function useCursorList<TPage, TItem>(
  list: CursorList<TPage, TItem>,
  { retainPrevious = false }: { retainPrevious?: boolean } = {},
) {
  const query = useInfiniteQuery({
    ...cursorListOptions(list),
    retryOnMount: false,
    placeholderData: retainPrevious ? keepPreviousData : undefined,
  });
  const httpStatus = query.error instanceof ApiError ? query.error.status : undefined;
  const denied = httpStatus === 401 || httpStatus === 403;
  const pages = query.data && !denied ? query.data.pages : null;
  const items = pages ? flatten(pages, list.items) : noItems;
  const state: NextPageState = {
    hasNextPage: query.hasNextPage,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
  };
  const load = (retry: boolean) => {
    if (shouldLoadNextPage(state, retry)) void query.fetchNextPage({ cancelRefetch: false });
  };
  return {
    status: pages ? ("ready" as const) : query.isError ? ("error" as const) : ("loading" as const),
    message: query.isError ? errorMessage(query.error, "資料暫時無法載入。") : undefined,
    httpStatus,
    pages,
    items,
    refreshing: query.isFetching && !query.isFetchingNextPage,
    hasMore: query.hasNextPage,
    more: (query.isFetchingNextPage
      ? "loading"
      : query.isFetchNextPageError
        ? "error"
        : "idle") satisfies MoreStatus as MoreStatus,
    loadMore: () => load(false),
    retryMore: () => load(true),
    reload: () => void query.refetch(),
  };
}
