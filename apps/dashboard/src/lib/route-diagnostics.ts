import type { paths } from "@/api/schema.gen";
import { isRoutePath } from "@/app/routes";
import { isChunkLoadError } from "./chunk-recovery";

type RouteReport = NonNullable<
  paths["/api/v1/me/client-errors"]["post"]["requestBody"]
>["content"]["application/json"];
const reported = new Set<string>();

export function diagnosticCode(error: unknown): RouteReport["code"] {
  if (error instanceof SyntaxError) return "syntax_error";
  if (isChunkLoadError(error)) return "chunk_fetch_failed";
  if (error instanceof Error && /before initialization|uninitialized variable/i.test(error.message))
    return "uninitialized_binding";
  if (error instanceof ReferenceError) return "undefined_reference";
  return "render_failed";
}

/** Report categories and asset names; never serialize the error or page data. */
export function reportRouteFailure(error: unknown): void {
  const route = window.location.pathname;
  if (!isRoutePath(route) || reported.size >= 20) return;
  const errorName =
    error instanceof Error &&
    ["Error", "TypeError", "ReferenceError", "SyntaxError"].includes(error.name)
      ? (error.name as RouteReport["errorName"])
      : "other";
  const src = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  const entry = src ? new URL(src, window.location.origin).pathname : null;
  const build = entry && /^\/assets\/index-[A-Za-z0-9_-]+\.js$/.test(entry) ? entry : null;
  const asset =
    error instanceof Error
      ? (error.message.match(/\/assets\/[A-Za-z0-9_-]+\.(?:js|css)/)?.[0] ?? null)
      : null;
  const detail: RouteReport = {
    route,
    code: diagnosticCode(error),
    errorName,
    build,
    asset,
    online: navigator.onLine,
  };
  const key = JSON.stringify(detail);
  if (reported.has(key)) return;
  reported.add(key);
  void fetch("/api/v1/me/client-errors", {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: key,
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}
