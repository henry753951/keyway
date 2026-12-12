import { useQuery } from "@tanstack/react-query";
import { getMyNas } from "./client";

/**
 * Whether the NAS connector is set up, from the same `/me/nas` read (and cache entry) as
 * NAS 帳號: undefined while it loads. A failed read counts as set up, so NAS choices never
 * disappear because of a network error.
 */
export function useNasConfigured(): boolean | undefined {
  const query = useQuery({
    queryKey: ["nas", "me"],
    queryFn: ({ signal }) => getMyNas(signal),
    staleTime: 5 * 60_000,
    retryOnMount: false,
  });
  return query.data?.configured ?? (query.isError ? true : undefined);
}
