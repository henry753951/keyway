import type { QueryKey } from "@tanstack/react-query";
import {
  getApps,
  getAdminApps,
  getAppCategories,
  getSyncOverview,
  getPasskeys,
  getMfaStatus,
  getIdentities,
  getSessions,
  getOAuthProviders,
} from "@/api/client";
import { queryClient } from "@/lib/query-client";
import { auditList } from "@/features/operations/audit-list";
import { userList } from "@/features/users/lib/user-list";
import { cursorListOptions, type CursorList } from "@/hooks/use-cursor-list";
import { loadGithubPeople } from "@/features/operations/client";
import { getMyNas, getNasOverview } from "@/features/nas/client";
import type { RoutePath } from "./routes";
import { loadAppRoutes } from "@/features/app-routes/client";
import { loadSignInProtection } from "@/features/operations/sign-in-protection/client";

function prepare<T>(key: QueryKey, load: (signal: AbortSignal) => Promise<T>) {
  // Repeated pointer/focus events must not retry an already failed preparation.
  // The visible page keeps its error and offers an explicit refetch.
  const state = queryClient.getQueryState(key);
  if (state?.status === "error" && state.fetchStatus === "idle") return Promise.resolve();
  // Shares the pages' session cache and in-flight work; failures remain visible in useResource.
  return queryClient.prefetchQuery({
    queryKey: key,
    queryFn: ({ signal }) => load(AbortSignal.any([signal, AbortSignal.timeout(15_000)])),
    retry: false,
  });
}

/** The first page of a cursor list, in the same cache entry the page grows. */
function prepareList<TPage, TItem>(list: CursorList<TPage, TItem>) {
  const state = queryClient.getQueryState(list.queryKey);
  if (state?.status === "error" && state.fetchStatus === "idle") return Promise.resolve();
  const options = cursorListOptions(list);
  return queryClient.prefetchInfiniteQuery({
    ...options,
    queryFn: (context) =>
      list.fetchPage(
        context.pageParam,
        AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]),
      ),
    retry: false,
  });
}

/** Prepare the destination's reads in the session cache without blocking navigation. */
export async function prepareRouteData(route: RoutePath, canManage: boolean): Promise<void> {
  // Admin pages are read only by those who may open them.
  if (route.startsWith("/admin") && !canManage) return;
  const reads: Promise<void>[] = [];
  switch (route) {
    case "/account/nas":
      reads.push(prepare(["nas", "me"], getMyNas));
      break;
    case "/admin/nas":
      reads.push(prepare(["nas", "admin"], getNasOverview));
      break;
    case "/":
      reads.push(prepare(["apps"], getApps));
      break;
    case "/security":
      reads.push(
        prepare(["account", "passkeys"], getPasskeys),
        prepare(["account", "mfa"], getMfaStatus),
        prepare(["account", "identities"], getIdentities),
        prepare(["account", "sessions"], getSessions),
      );
      break;
    case "/security/passkeys":
      reads.push(prepare(["account", "passkeys"], getPasskeys));
      break;
    case "/security/authenticator":
      reads.push(prepare(["account", "mfa"], getMfaStatus));
      break;
    case "/security/linked":
      reads.push(
        prepare(["account", "identities"], getIdentities),
        prepare(["oauth-providers"], getOAuthProviders),
      );
      break;
    case "/security/sessions":
      reads.push(prepare(["account", "sessions"], getSessions));
      break;
    case "/admin/users":
      // The NAS step and row show only when NAS is set up (`useNasConfigured`).
      reads.push(prepareList(userList("")), prepare(["nas", "me"], getMyNas));
      break;
    // Both lists show the same entries: apps, the routes behind some of them, the categories.
    case "/admin/apps":
    case "/admin/routes":
    case "/services/apps":
    case "/services/routes":
      reads.push(
        prepare(["admin", "apps"], getAdminApps),
        prepare(["admin", "app-routes"], loadAppRoutes),
        prepare(["admin", "app-categories"], getAppCategories),
      );
      break;
    case "/admin/sign-in":
      reads.push(prepare(["admin", "sign-in-protection"], loadSignInProtection));
      break;
    case "/admin/sync":
      reads.push(
        prepare(["admin", "sync"], getSyncOverview),
        prepare(["admin", "sync", "github-people"], loadGithubPeople),
      );
      break;
    case "/admin/audit":
      reads.push(prepareList(auditList));
      break;
  }
  await Promise.all(reads);
}
