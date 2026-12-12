import type { components } from "@/api/schema.gen";
import { ZodMiniEnum } from "zod/mini";
import { schemas } from "@/api/schemas.zod.gen";
import { isRoutePath } from "@/app/routes";

/**
 * Slow-request diagnostics: pages that sat on a skeleton for seconds although every
 * server hop measures fast. Any request the dashboard waits on for 4 s or more, or that is still
 * pending at 10 s, sends one report with the browser's own view of where the time went (Resource
 * Timing), so a stall between the browser and Keyway can be told from a slow server. Reports
 * carry path templates and timings only: no IDs, query values, bodies or headers.
 */

export type SlowRequest = components["schemas"]["ClientSlowRequest"];
type Kind = SlowRequest["kind"];

export const SLOW_MS = 4_000;
export const PENDING_MS = 10_000;
/** Per tab: at most this many reports in a window, and one per path template in it. */
const TAB_LIMIT = 8;
const WINDOW_MS = 10 * 60_000;

const inflight = new Map<string, number>();
let sent: { at: number; key: string }[] = [];

type Path = SlowRequest["path"];
const paths = schemas.ClientDiagnosticPath;
// A lowercase username is indistinguishable from an ordinary word. Match the generated
// routes, emitting the template itself, never any segment of the original URL.
const templates = (paths instanceof ZodMiniEnum ? paths.options : [])
  .filter((path): path is Path => typeof path === "string" && path.startsWith("/api/v1/"))
  .map((path) => ({ path, parts: path.split("/") }));

export function pathTemplate(url: string): Path | null {
  const parts = url.split(/[?#]/, 1)[0]!.split("/");
  return (
    templates.find(
      ({ parts: pattern }) =>
        pattern.length === parts.length &&
        pattern.every((segment, i) =>
          segment === ":id" ? Boolean(parts[i]) : segment === parts[i],
        ),
    )?.path ?? null
  );
}

const ms = (value: number) => Math.max(0, Math.min(600_000, Math.round(value)));

/** The phases of the newest Resource Timing entry for `url` that started at or after `since`. */
export function timingFor(url: string, since: number): SlowRequest["timing"] {
  if (typeof performance === "undefined" || !performance.getEntriesByName) return null;
  const entries = performance
    .getEntriesByName(url, "resource")
    .filter((entry): entry is PerformanceResourceTiming => entry.startTime >= since - 50);
  const entry = entries.at(-1);
  if (!entry) return null;
  // Cross-origin entries without Timing-Allow-Origin report 0 for every phase but the total.
  const sent = entry.requestStart || entry.fetchStart;
  return {
    queued: ms((entry.domainLookupStart || sent) - entry.startTime),
    dns: ms(entry.domainLookupEnd - entry.domainLookupStart),
    connect: ms(entry.connectEnd - entry.connectStart),
    tls: ms(entry.secureConnectionStart > 0 ? entry.connectEnd - entry.secureConnectionStart : 0),
    ttfb: ms(entry.responseStart - sent),
    download: ms(entry.responseEnd - entry.responseStart),
    protocol:
      (["http/1.0", "http/1.1", "h2", "h3"] as const).find(
        (protocol) => protocol === entry.nextHopProtocol,
      ) ?? "other",
    transferSize: Math.max(0, Math.round(entry.transferSize ?? 0)),
  };
}

/** Sends one report unless this tab's budget is spent. Never tracked itself. */
export function sendReport(
  report: SlowRequest,
  now = Date.now(),
  post: (body: string) => void = defaultPost,
): boolean {
  sent = sent.filter((item) => now - item.at < WINDOW_MS);
  const key = `${report.kind} ${report.method} ${report.path}`;
  if (sent.length >= TAB_LIMIT || sent.some((item) => item.key === key)) return false;
  sent.push({ at: now, key });
  post(JSON.stringify(report));
  return true;
}

function defaultPost(body: string) {
  void fetch("/api/v1/me/client-diagnostics", {
    method: "POST",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
    keepalive: true,
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body,
    signal: AbortSignal.timeout(15_000),
  })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** For tests: forget what this tab has sent. */
export function resetSlowRequests() {
  sent = [];
  inflight.clear();
}

/**
 * Call when a request starts; call the returned function with its status (or null) when it
 * settles. `url` may be relative; `label` replaces the path for things without one (chunks).
 */
export function trackRequest(
  kind: Kind,
  url: string,
  method = "GET",
  label?: Path,
): (status: number | null) => void {
  // Diagnostics never break the request they watch: anything missing (tests, old browsers)
  // turns the tracker off.
  try {
    return track(kind, url, method, label);
  } catch {
    return () => {};
  }
}

function track(
  kind: Kind,
  url: string,
  method: string,
  label: Path | undefined,
): (status: number | null) => void {
  const absolute = new URL(url, window.location.origin);
  const origin = absolute.origin;
  const path = label ?? pathTemplate(absolute.pathname);
  const page = window.location.pathname;
  if (
    origin !== window.location.origin ||
    !path ||
    !isRoutePath(page) ||
    path === "/api/v1/auth/sign-in/requests/:id"
  )
    return () => {};
  const started = performance.now();
  inflight.set(origin, (inflight.get(origin) ?? 0) + 1);
  let reported = false;
  const report = (status: number | null, pending: boolean) => {
    reported = true;
    try {
      send(status, pending);
    } catch {
      // A report that cannot be built is dropped.
    }
  };
  const send = (status: number | null, pending: boolean) =>
    sendReport({
      kind,
      method:
        (["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const).find(
          (value) => value === method.toUpperCase(),
        ) ?? "GET",
      path,
      status: status !== null && status >= 100 && status <= 599 ? status : null,
      pending,
      durationMs: ms(performance.now() - started),
      timing: pending ? null : timingFor(absolute.href, started),
      serviceWorker: Boolean(navigator.serviceWorker?.controller),
      visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
      online: navigator.onLine,
      inflight: Math.min(1000, inflight.get(origin) ?? 0),
      page,
    });
  const timer = window.setTimeout(() => report(null, true), PENDING_MS);
  let settled = false;
  return (status) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    inflight.set(origin, Math.max(0, (inflight.get(origin) ?? 1) - 1));
    if (reported || performance.now() - started < SLOW_MS) return;
    // The Resource Timing entry lands when the body ends; read it on the next task.
    window.setTimeout(() => report(status, false), 0);
  };
}

/** A lazy chunk's loader, timed like a request (`/chunk/<name>`). */
export function timedImport<T>(label: Path, load: () => Promise<T>): () => Promise<T> {
  return () => {
    const done = trackRequest("chunk", "/assets/", "GET", label);
    return load().then(
      (module) => {
        done(200);
        return module;
      },
      (error: unknown) => {
        done(null);
        throw error;
      },
    );
  };
}

/** Same-origin `/assets/` files (nested chunks, CSS, fonts) that took 4 s or more. */
export function watchSlowAssets(): () => void {
  if (typeof PerformanceObserver === "undefined") return () => {};
  try {
    const observer = new PerformanceObserver((list) => {
      const page = window.location.pathname;
      if (!isRoutePath(page)) return;
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (entry.duration < SLOW_MS) continue;
        try {
          const url = new URL(entry.name, window.location.origin);
          if (url.origin !== window.location.origin || !url.pathname.startsWith("/assets/"))
            continue;
          const file = url.pathname;
          const path = file.endsWith(".js")
            ? "/asset/script"
            : file.endsWith(".css")
              ? "/asset/style"
              : /\.woff2?$/.test(file)
                ? "/asset/font"
                : "/asset/other";
          sendReport({
            kind: "asset",
            method: "GET",
            path,
            status: entry.responseStatus || null,
            pending: false,
            durationMs: ms(entry.duration),
            timing: timingFor(entry.name, entry.startTime),
            serviceWorker: Boolean(navigator.serviceWorker?.controller),
            visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
            online: navigator.onLine,
            inflight: Math.min(1000, inflight.get(window.location.origin) ?? 0),
            page,
          });
        } catch {
          // Ignore incomplete or unsupported resource entries.
        }
      }
    });
    observer.observe({ type: "resource", buffered: false });
    return () => observer.disconnect();
  } catch {
    return () => {};
  }
}
