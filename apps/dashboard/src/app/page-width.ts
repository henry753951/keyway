import type { RoutePath } from "./routes";

/**
 * Every page is one of two widths, from this one map (not its own max-width): narrow for forms,
 * settings, reading and plain row lists; wide for dashboards, tables and audit logs.
 */
export type PageWidth = "narrow" | "wide";

const wideRoutes = new Set<RoutePath>(["/admin", "/admin/audit", "/docs/gateway"]);

export function pageWidth(route: RoutePath): PageWidth {
  return wideRoutes.has(route) ? "wide" : "narrow";
}

/** The class the page's view takes: narrow pages are a centred column, wide pages use the shell. */
export function pageWidthClass(width: PageWidth): string | undefined {
  return width === "narrow" ? "max-w-3xl" : undefined;
}

/** Pages that are fixed panes (a list beside its reader) from PANES_QUERY: no width cap then. */
export const paneRoutes = new Set<RoutePath>(["/announcements"]);
