import { getUsers, type UserFilters } from "@/api/client";
import type { UserListItem, UserPage } from "@/api/contract";
import type { CursorList } from "@/hooks/use-cursor-list";

/** 成員's toolbar state in the URL (`?q=lin&status=PENDING&role=admin&passkey=no&sort=name`). */
export type UserQuery = {
  q: string;
  status: "all" | "PENDING" | "ACTIVE" | "DISABLED";
  role: string;
  passkey: "all" | "yes" | "no";
  sort: "newest" | "oldest" | "name";
};

export const userQueryDefaults: UserQuery = {
  q: "",
  status: "all",
  role: "all",
  passkey: "all",
  sort: "newest",
};

const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

/** Unknown values in a shared URL fall back to the defaults instead of an error. */
export function normalizeUserQuery(query: UserQuery): UserQuery {
  return {
    q: query.q.slice(0, 100),
    status: pick(query.status, ["all", "PENDING", "ACTIVE", "DISABLED"], "all"),
    role: /^[a-z][a-z0-9:_-]{0,39}$/.test(query.role) ? query.role : "all",
    passkey: pick(query.passkey, ["all", "yes", "no"], "all"),
    sort: pick(query.sort, ["newest", "oldest", "name"], "newest"),
  };
}

export const isUserQueryNarrowed = (query: UserQuery) =>
  query.q.trim() !== "" ||
  query.status !== "all" ||
  query.role !== "all" ||
  query.passkey !== "all";

/** The API's filters for a toolbar state; "all" and the default sort are left out. */
export function userFilters(query: UserQuery): UserFilters {
  return {
    ...(query.status !== "all" ? { status: query.status } : {}),
    ...(query.role !== "all" ? { role: query.role } : {}),
    ...(query.passkey !== "all" ? { passkey: query.passkey } : {}),
    ...(query.sort !== "newest" ? { sort: query.sort } : {}),
  };
}

/**
 * Accounts matching a search (a string) or a whole toolbar state, 50 per page; the route
 * prefetch, the command palette and the page share the first one.
 */
export function userList(search: string | UserQuery = ""): CursorList<UserPage, UserListItem> {
  const query = typeof search === "string" ? { ...userQueryDefaults, q: search } : search;
  const text = query.q.trim();
  const filters = userFilters(query);
  return {
    queryKey: Object.keys(filters).length
      ? ["admin", "users", text, filters]
      : ["admin", "users", text],
    fetchPage: (cursor, signal) => getUsers(text, cursor, signal, filters),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}

/** How many accounts match: the first page is read and its `total` counts every match. */
export async function countUsers(filters: UserFilters, signal: AbortSignal): Promise<number> {
  return (await getUsers("", undefined, signal, filters)).total;
}
