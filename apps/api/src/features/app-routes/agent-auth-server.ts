import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AgentApi } from "./agent-api.ts";
import type { LocalSession } from "./agent-access-state.ts";
import type { AgentSettings } from "./agent-settings.ts";
import { redeemReplySchema } from "./agent-stream-protocol.ts";
import type { UsageLog } from "./agent-usage.ts";
import type { PolicyTable } from "./access-policy.ts";
import {
  checkAccess,
  cookieNames,
  digestHex,
  readCookie,
  type AccessIndex,
  type AccessSession,
  type TokenLimiter,
} from "./gateway-access.ts";
import { targetProblem, type parseCidrList } from "./gateway-config.ts";
import type { IdentitySigner } from "./gateway-identity.ts";
import { messagePage } from "../../lib/html-page.ts";
import { reservedPath, type ReservedLimiter, type Tombstones } from "./reserved-paths.ts";

const callbackPage = messagePage({
  title: "登入連結已失效",
  message: "請回到原本的網址重新開啟。",
});

/**
 * The agent's server behind Traefik: the forwardAuth access check (memory lookups only), the
 * end of a sign-in, the reserved `/_keyway/` paths and the access-state health check. State the
 * agent replaces (policy, access state, identity signer, ingress blocks) is read per request.
 */
export function authServer(deps: {
  settings: Pick<
    AgentSettings,
    "GATEWAY_INGRESS_POD_HOST" | "KEYWAY_PUBLIC_ORIGIN" | "GATEWAY_ADMIN_SUFFIX"
  >;
  api: AgentApi;
  policy: () => PolicyTable | null;
  access: () => AccessIndex | null;
  identity: () => IdentitySigner | null;
  ingressBlocks: () => ReturnType<typeof parseCidrList> | null;
  ingressError: () => string | null;
  limiter: TokenLimiter;
  reservedLimiter: ReservedLimiter;
  tombstones: Tombstones;
  local: Map<string, LocalSession>;
  usage: UsageLog;
  signOut: (hash: string, expiresAt: number) => void;
}) {
  const { settings, api } = deps;

  function send(response: ServerResponse, status: number, head: Record<string, string>, body = "") {
    response.writeHead(status, head);
    response.end(body);
  }
  const header = (request: IncomingMessage) => (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value.join(", ") : value;
  };

  /** Traefik's forwardAuth: memory lookups only, never a call to the API. */
  function check(request: IncomingMessage, response: ServerResponse, url: URL) {
    const policy = deps.policy();
    const ingressBlocks = deps.ingressBlocks();
    const routeId = url.searchParams.get("route") ?? "";
    if (settings.GATEWAY_INGRESS_POD_HOST) {
      const route = policy?.routes.get(routeId)?.route;
      const direct = route ? route.upstream.host : null;
      if (!ingressBlocks || (direct && targetProblem(direct, [], ingressBlocks, true))) {
        response.writeHead(503, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "retry-after": "5",
        });
        response.end(
          JSON.stringify({
            error: ingressBlocks ? "ingress_self_target" : "ingress_discovery_unavailable",
          }),
        );
        return;
      }
    }
    const get = header(request);
    const result = checkAccess(
      policy,
      deps.access(),
      deps.limiter,
      {
        routeId,
        routingHash: url.searchParams.get("r"),
        method: (get("x-forwarded-method") ?? "GET").toUpperCase(),
        proto: get("x-forwarded-proto") === "http" ? "http" : "https",
        host: (get("x-forwarded-host") ?? "").toLowerCase(),
        uri: get("x-forwarded-uri") ?? "/",
        accept: get("accept") ?? "",
        headers: get,
      },
      {
        authOrigin: settings.KEYWAY_PUBLIC_ORIGIN,
        now: Date.now(),
        newState: () => randomBytes(32).toString("base64url"),
        identity: deps.identity(),
        adminSuffix: settings.GATEWAY_ADMIN_SUFFIX,
      },
    );
    if (result.tokenId) deps.usage.record(result.tokenId);
    send(response, result.status, result.headers, result.body);
  }

  /** The end of a sign-in: the API hands over a session for this browser on this app. */
  async function callback(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = header(request);
    const host = (get("host") ?? "").toLowerCase();
    const proto = get("x-forwarded-proto") === "http" ? "http" : "https";
    const route = deps.policy()?.servedOn(host)?.route;
    const names = cookieNames(proto === "https");
    const state = readCookie(get("cookie"), names.state);
    const code = url.searchParams.get("code") ?? "";
    const fail = () =>
      send(
        response,
        400,
        { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        callbackPage,
      );
    if (!route || !state || !deps.access()) return fail();
    try {
      const reply = await fetch(`${api.base}/api/v1/gateway-agent/redeem`, {
        method: "POST",
        headers: { ...api.headers, "content-type": "application/json" },
        body: JSON.stringify({ code, state, routeId: route.id, host }),
        signal: AbortSignal.any([api.signal, AbortSignal.timeout(10_000)]),
      });
      if (reply.status !== 200) return fail();
      const data = redeemReplySchema.parse(await reply.json());
      const target = new URL(data.returnUrl);
      if (target.host !== host || data.hash !== digestHex(data.token)) return fail();
      const principal =
        data.principal ?? (data.user ? { kind: "member" as const, user: data.user } : null);
      if (!principal) return fail();
      if (principal.kind === "guest" && principal.guest.route !== route.id) return fail();
      const row: AccessSession = {
        hash: data.hash,
        route: route.id,
        kind: principal.kind,
        principal: principal.kind === "member" ? principal.user.id : principal.guest.id,
        expiresAt: data.expiresAt,
      };
      const who = principal.kind === "member" ? principal.user : principal.guest;
      // A newer signed state may have arrived while the redeem was in flight.
      const current = deps.access();
      if (!current || data.expiresAt <= Date.now()) return fail();
      if (data.generation !== undefined && current.generation >= data.generation) {
        if (!current.sessions.has(data.hash)) return fail();
      } else {
        current.addSession(row, who);
        deps.local.set(data.hash, {
          generation: data.generation ?? null,
          at: Date.now(),
          row,
          principal: who,
        });
      }
      const secure = proto === "https" ? "; Secure" : "";
      const maxAge = Math.max(0, Math.floor((data.expiresAt - Date.now()) / 1000));
      // 「只在這次」: no Max-Age, so the cookie ends with the browser session.
      const lifetime = data.persistent ? `; Max-Age=${maxAge}` : "";
      response.writeHead(303, {
        location: target.href,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "set-cookie": [
          `${names.session}=${data.token}; Path=/; HttpOnly; SameSite=Lax${lifetime}${secure}`,
          `${names.state}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
        ],
      });
      response.end();
    } catch {
      fail();
    }
  }

  return createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.local");
    // Visitors reach this server through the `/_keyway/` router: a path that URL parsing would
    // rewrite (dot segments, encoded dots) must not turn into `/check` or `/healthz`.
    if ((request.url ?? "/").split("?")[0] !== url.pathname)
      return send(response, 400, { "content-type": "text/plain" }, "ambiguous path");
    if (url.pathname === "/check") return check(request, response, url);
    if (url.pathname === "/_keyway/auth/callback") return void callback(request, response, url);
    if (url.pathname.startsWith("/_keyway/")) {
      const get = header(request);
      const forwarded = (get("x-forwarded-for") ?? "").split(",").map((part) => part.trim());
      const result = reservedPath({
        policy: deps.policy(),
        access: deps.access(),
        method: (request.method ?? "GET").toUpperCase(),
        proto: get("x-forwarded-proto") === "http" ? "http" : "https",
        host: (get("host") ?? "").toLowerCase(),
        url,
        headers: get,
        client: forwarded.at(-1) || request.socket.remoteAddress || "unknown",
        now: Date.now(),
        authOrigin: settings.KEYWAY_PUBLIC_ORIGIN,
        newState: () => randomBytes(32).toString("base64url"),
        limiter: deps.reservedLimiter,
        tombstones: deps.tombstones,
        signOut: deps.signOut,
      });
      if (result) return send(response, result.status, result.headers, result.body);
    }
    if (url.pathname === "/healthz") {
      const access = deps.access();
      const ingressError = deps.ingressError();
      const fresh = (access?.fresh(Date.now()) ?? false) && !ingressError;
      return send(
        response,
        fresh ? 200 : 503,
        { "content-type": "text/plain" },
        ingressError ??
          (access
            ? `${fresh ? "access" : "stale access"} g${access.generation}`
            : "no access state"),
      );
    }
    send(response, 404, { "content-type": "text/plain" }, "not found");
  });
}
