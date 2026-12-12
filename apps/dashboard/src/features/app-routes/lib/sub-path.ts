/**
 * The route settings edited in a sheet over an entry's page. Name, category and listing are
 * the entry's own settings (features/catalog), the same for every kind of entry.
 */
export const routeSections = ["general", "ingress", "target", "allowlist"] as const;
export type RouteSection = (typeof routeSections)[number];
