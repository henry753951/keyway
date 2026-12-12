import { Bookmark, HardDrive, KeyRound, Route, Waypoints, type LucideIcon } from "lucide-react";
import type { AdminApp } from "@/api/contract";
import { DEFAULT_CATEGORY, sortCategories } from "@/lib/application-category";

/**
 * 應用目錄 and 自架服務 list the same things: every entry is an app, and some of them are
 * served by a route or owned by the NAS settings. The kind says which, wherever it is shown.
 */
export type ItemKind = "bookmark" | "sso" | "route" | "nas" | "gateway";

export const kindMeta: Record<
  ItemKind,
  { label: string; icon: LucideIcon; text: string; tile: string }
> = {
  bookmark: {
    label: "書籤",
    icon: Bookmark,
    text: "text-kind-bookmark",
    tile: "bg-kind-bookmark/10 text-kind-bookmark",
  },
  sso: {
    label: "單一登入",
    icon: KeyRound,
    text: "text-kind-sso",
    tile: "bg-kind-sso/10 text-kind-sso",
  },
  route: {
    label: "自架服務",
    icon: Route,
    text: "text-kind-route",
    tile: "bg-kind-route/10 text-kind-route",
  },
  nas: {
    label: "NAS",
    icon: HardDrive,
    text: "text-kind-nas",
    tile: "bg-kind-nas/10 text-kind-nas",
  },
  gateway: {
    label: "前置驗證",
    icon: Waypoints,
    text: "text-kind-gateway",
    tile: "bg-kind-gateway/10 text-kind-gateway",
  },
};

type KindSource = Pick<AdminApp, "type" | "managedBy"> &
  Partial<Pick<AdminApp, "ssoApplicationId">>;

export function kindOf(app: KindSource): ItemKind {
  if (app.managedBy === "nas") return "nas";
  // A route's app is a bookmark (public) or forward-auth entry; the route decides which.
  if (app.managedBy === "app-route") return "route";
  if (app.type === "OIDC" || app.type === "SAML") return "sso";
  return app.type === "FORWARD_AUTH" ? "gateway" : "bookmark";
}

/** A route whose service signs people in with a linked OIDC/SAML app: one entry for both. */
export const hasLinkedSso = (app: KindSource) =>
  app.managedBy === "app-route" && Boolean(app.ssoApplicationId);

/** The label shown next to the name: 單一登入 says which protocol, a linked route says both. */
export function kindLabel(app: KindSource): string {
  const kind = kindOf(app);
  if (hasLinkedSso(app)) return `${kindMeta.route.label} · ${kindMeta.sso.label}`;
  return kind === "sso" ? `單一登入 · ${app.type}` : kindMeta[kind].label;
}

/**
 * The entries the catalog lists: a route's sign-in app is part of the route's entry, so it has
 * no row of its own while that route is in the list (someone who sees only the sign-in app still
 * gets it as a row).
 */
export function catalogEntries<T extends Pick<AdminApp, "id" | "routeApplicationId">>(
  apps: readonly T[],
): T[] {
  const ids = new Set(apps.map((app) => app.id));
  return apps.filter((app) => !app.routeApplicationId || !ids.has(app.routeApplicationId));
}

/** The entry an app is shown under: its route's, when it is a route's sign-in app. */
export function entryIdOf(
  apps: readonly Pick<AdminApp, "id" | "routeApplicationId">[],
  id: string,
): string {
  const app = apps.find((item) => item.id === id);
  const route = app?.routeApplicationId;
  return route && apps.some((item) => item.id === route) ? route : id;
}

export type KindFilter = "all" | Exclude<ItemKind, "nas">;
/** The NAS app signs in with OIDC, so it is found under 單一登入; so is a route with one. */
const filtersOf = (app: KindSource): Exclude<KindFilter, "all">[] => {
  const kind = kindOf(app);
  if (kind === "nas") return ["sso"];
  return hasLinkedSso(app) ? ["route", "sso"] : [kind];
};

/** Whether signing in goes through Keyway: an OIDC/SAML app, the NAS, or a route with one. */
export const signsIn = (app: KindSource) => filtersOf(app).includes("sso");

/**
 * 應用目錄 / 我的應用 toolbar state, kept in the URL query (`?q=nas&kind=sso&sort=name`).
 * `owner` (console only): `all`, `mine`, `none` (管理員管理) or a member's id.
 */
export type DirectoryQuery = {
  q: string;
  kind: string;
  sso: string;
  owner: string;
  sort: string;
};
export const directoryDefaults: DirectoryQuery = {
  q: "",
  kind: "all",
  sso: "all",
  owner: "all",
  sort: "category",
};
export const directorySorts = [
  { value: "category", label: "依類別" },
  { value: "name", label: "名稱" },
  { value: "updated", label: "最近更新" },
] as const;

/** Whether anything narrows the list (the search box included). */
export const isFiltered = (query: DirectoryQuery) =>
  query.q.trim() !== "" || query.kind !== "all" || query.sso !== "all" || query.owner !== "all";

/** 全部 plus each kind that has at least one entry, in a fixed order. */
export function kindFilters(apps: KindSource[]): { value: KindFilter; label: string }[] {
  const present = new Set(apps.flatMap(filtersOf));
  const order: Exclude<KindFilter, "all">[] = ["bookmark", "sso", "route", "gateway"];
  return [
    { value: "all", label: "全部類型" },
    ...order
      .filter((kind) => present.has(kind))
      .map((kind) => ({ value: kind, label: kindMeta[kind].label })),
  ];
}

/** 全部負責人, 我的, 管理員管理 and each other owner, by name. */
export function ownerFilters(
  apps: readonly Pick<AdminApp, "owner">[],
  viewerId: string,
): { value: string; label: string }[] {
  const others = new Map<string, string>();
  for (const app of apps)
    if (app.owner && (app.owner.kind === "role" || app.owner.id !== viewerId))
      others.set(app.owner.id, app.owner.name);
  return [
    { value: "all", label: "全部負責人" },
    { value: "mine", label: "我的" },
    ...(apps.some((app) => !app.owner) ? [{ value: "none", label: "管理員管理" }] : []),
    ...[...others]
      .sort((a, b) => a[1].localeCompare(b[1], "zh-Hant"))
      .map(([value, label]) => ({ value, label })),
  ];
}

export function filterApps<
  T extends KindSource &
    Pick<AdminApp, "mine" | "category" | "owner" | "name" | "url" | "updatedAt">,
>(apps: T[], query: DirectoryQuery): T[] {
  const words = query.q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = apps.filter((app) => {
    if (query.kind !== "all" && !filtersOf(app).includes(query.kind as Exclude<KindFilter, "all">))
      return false;
    if (query.sso === "yes" && !signsIn(app)) return false;
    if (query.sso === "no" && signsIn(app)) return false;
    if (query.owner === "mine" && !app.mine) return false;
    if (query.owner === "none" && app.owner) return false;
    if (!["all", "mine", "none"].includes(query.owner) && app.owner?.id !== query.owner)
      return false;
    const text = `${app.name} ${hostOf(app.url)} ${app.category} ${app.owner?.name ?? ""}`;
    return words.every((word) => text.toLocaleLowerCase().includes(word));
  });
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "zh-Hant");
  return query.sort === "updated"
    ? shown.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || byName(a, b))
    : query.sort === "name"
      ? shown.sort(byName)
      : shown;
}

/**
 * One category list for every picker and filter: the server's shared list plus any category
 * still in use, by name, with 未分類 (where new entries go) always offered and last.
 */
export function mergeCategories(
  shared: readonly string[],
  apps: readonly Pick<AdminApp, "category">[],
): string[] {
  return sortCategories([...shared, ...apps.map((app) => app.category), DEFAULT_CATEGORY]);
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
