import type { Context } from "hono";
import type { ChangeResult } from "./route-changes.ts";
import { routeView } from "./store.ts";
import type { RouteSuffixes } from "./suffixes.ts";

/** A route change's answer: the route with its receipt, or why nothing was saved. */
export function answerChange(c: Context, result: ChangeResult, suffixes: RouteSuffixes | null) {
  if (result.ok)
    return c.json({ ...routeView(result.route, suffixes), receipt: result.receipt }, 200);
  switch (result.kind) {
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "revision_not_found":
      return c.json({ error: "revision_not_found" }, 404);
    case "invalid":
      return c.json({ error: result.problem }, 400);
    case "forbidden":
      return c.json({ error: result.problem }, 403);
    case "hostname_exists":
      return c.json({ error: "hostname_exists" }, 409);
    case "conflict":
      return c.json(
        {
          error: "route_revision_conflict" as const,
          conflictingFields: result.conflictingFields,
          by: result.by,
          at: result.at,
        },
        409,
      );
    case "config_invalid":
      return c.json(
        {
          error: "gateway_config_invalid" as const,
          problem: result.problem,
          routeId: result.routeId,
        },
        422,
      );
    default:
      return result satisfies never;
  }
}
