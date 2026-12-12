import { externalsAdmitted } from "./member-access.ts";
import type { PolicyTable } from "./access-policy.ts";
import {
  cookieNames,
  digestHex,
  readCookie,
  signInRedirect,
  type AccessIndex,
  type CheckResult,
} from "./gateway-access.ts";
import { sessionSid } from "./gateway-identity.ts";
import { escapeHtml, htmlPage, submitButton } from "../../lib/html-page.ts";

/**
 * `/_keyway/*` on every routed app, answered by the agent from memory: a sign-in link an app can
 * offer (`login`, also silently with `prompt=none`), sign-out (`logout`) and who the browser is
 * signed in as (`me`). Only `logout` tells the API anything, and not on the request path.
 */

/** Requests per minute per client address for `login` (each one creates a state cookie). */
export class ReservedLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private readonly limit: number;
  constructor(limit = 60) {
    this.limit = limit;
  }
  take(key: string, now: number): boolean {
    const window = this.windows.get(key);
    if (!window || now - window.start >= 60_000) {
      if (this.windows.size > 50_000)
        for (const [id, entry] of this.windows)
          if (now - entry.start >= 60_000) this.windows.delete(id);
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    window.count += 1;
    return window.count <= this.limit;
  }
}

/** Signed-out sessions, kept until they would have expired so no older state brings them back. */
export type Tombstones = Map<string, number>;

/**
 * A return path an app may ask for: relative, starting with one "/", no backslashes or control
 * characters, at most 2048 characters. Anything else returns to "/".
 */
export function safeReturn(value: string | null): string {
  if (
    !value ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    [...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
  )
    return "/";
  return value;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  status,
  headers: {
    "content-type": "application/json",
    "cache-control": "no-store",
    vary: "Cookie",
    ...headers,
  },
  body: JSON.stringify(body),
});

const logoutPage = (action: string) =>
  htmlPage(
    "登出",
    `<form method="post" action="${escapeHtml(action)}"><h1>登出這個應用？</h1><p>Sign out of this app?</p>${submitButton("登出 Sign out")}</form>`,
  );

export type ReservedContext = {
  policy: PolicyTable | null;
  access: AccessIndex | null;
  method: string;
  proto: "http" | "https";
  host: string;
  url: URL;
  headers: (name: string) => string | undefined;
  /** The client address Traefik saw, for the login limit. */
  client: string;
  now: number;
  authOrigin: string;
  newState: () => string;
  limiter: ReservedLimiter;
  tombstones: Tombstones;
  /** Ends a session here at once and tells the API (queued, retried). */
  signOut: (hash: string, expiresAt: number) => void;
};

/** The answer for a `/_keyway/` path, or null when it is not one of these. */
export function reservedPath(context: ReservedContext): CheckResult | null {
  const route = context.policy?.servedOn(context.host)?.route;
  const path = context.url.pathname;
  if (!["/_keyway/login", "/_keyway/logout", "/_keyway/me"].includes(path)) return null;
  if (!route) return json(404, { error: "route_not_found" });
  const signInPossible = route.access.members || route.access.externals;
  const names = cookieNames(context.proto === "https");
  const cookie = readCookie(context.headers("cookie"), names.session);

  if (path === "/_keyway/login") {
    if (context.method !== "GET" && context.method !== "HEAD")
      return json(405, { error: "method_not_allowed" }, { allow: "GET" });
    if (!signInPossible) return json(404, { error: "sign_in_not_available" });
    if (!context.limiter.take(context.client, context.now))
      return json(429, { error: "rate_limited" }, { "retry-after": "60" });
    const back = safeReturn(context.url.searchParams.get("return"));
    return signInRedirect(route.id, `${context.proto}://${route.host}${back}`, {
      authOrigin: context.authOrigin,
      optional: true,
      secure: context.proto === "https",
      state: context.newState(),
      silent: context.url.searchParams.get("prompt") === "none",
    });
  }

  if (path === "/_keyway/me") {
    const index = context.access;
    const principal =
      index?.fresh(context.now) && cookie && !context.tombstones.has(digestHex(cookie))
        ? index.principal(cookie, route.id, context.now)
        : undefined;
    const signedOut = { signedIn: false, login: "/_keyway/login" };
    if (!principal || !index) return json(200, signedOut);
    if (principal.kind === "member") {
      if (!index.admits(route, principal.user)) return json(200, signedOut);
      return json(200, {
        signedIn: true,
        kind: "member",
        sub: principal.user.id,
        email: principal.user.email,
        name: principal.user.name ?? principal.user.username,
        username: principal.user.username,
        roles: principal.user.roles,
        sid: sessionSid(principal.session.hash),
        expiresAt: new Date(principal.session.expiresAt).toISOString(),
      });
    }
    if (!externalsAdmitted(route.access.externals ?? false)) return json(200, signedOut);
    return json(200, {
      signedIn: true,
      kind: "external",
      sub: principal.guest.sub,
      email: principal.guest.email,
      ...(principal.guest.name && { name: principal.guest.name }),
      sid: sessionSid(principal.session.hash),
      expiresAt: new Date(
        Math.min(principal.session.expiresAt, principal.guest.expiresAt ?? Infinity),
      ).toISOString(),
    });
  }

  // logout
  const back = safeReturn(context.url.searchParams.get("return"));
  const action = `/_keyway/logout?return=${encodeURIComponent(back)}`;
  if (context.method === "GET" || context.method === "HEAD")
    return {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      },
      body: logoutPage(action),
    };
  if (context.method !== "POST")
    return json(405, { error: "method_not_allowed" }, { allow: "GET, POST" });
  // A page elsewhere must not sign people out: same-site fetch metadata, or a matching Origin.
  const site = context.headers("sec-fetch-site");
  const origin = context.headers("origin");
  const own = `${context.proto}://${route.host}`;
  if (site ? site !== "same-origin" : origin !== own)
    return json(403, { error: "cross_site_logout" });
  if (cookie) {
    const hash = digestHex(cookie);
    const session = context.access?.sessions.get(hash);
    context.signOut(hash, session?.expiresAt ?? context.now + 86_400_000);
  }
  const secure = context.proto === "https" ? "; Secure" : "";
  return {
    status: 303,
    headers: {
      location: back,
      "cache-control": "no-store",
      "set-cookie": `${names.session}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    },
  };
}
