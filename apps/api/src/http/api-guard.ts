import type { Context, MiddlewareHandler } from "hono";
import { LIMITS, policyFor, type Caller, type Limit, type Matched } from "../lib/api-policy.ts";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import { takeHit } from "../lib/rate-limit.ts";
import {
  apiTokenOf,
  apiTokenValue,
  bearerToken,
  InvalidBearerToken,
  sourceOf,
  type Authenticated,
} from "./context.ts";

/** Callers with their own credentials and budgets: the API guard leaves them alone. */
// Streaming and code exchange are plain Hono routes with their own gateway credentials.
const agentOperations = new Set([
  "GET /api/v1/gateway-agent/stream",
  "POST /api/v1/gateway-agent/redeem",
  "POST /api/v1/gateway-agent/sessions/revoke",
  "POST /api/v1/gateway-agent/probe-results",
  "POST /api/v1/gateway-agent/usage",
]);
const SERVICE_CALLERS: readonly Caller[] = [
  "alertmanager",
  "gateway_agent",
  "route_token",
  "action_link",
];
/** Retry-After for a 429 a feature answered without one. */
const DEFAULT_RETRY_AFTER = 60;

/** The one shape of a 429: `{ error, retryAfter }` and `Retry-After`. */
export function tooManyRequests<E extends string = "rate_limited">(
  c: Context,
  retryAfter: number,
  error: E = "rate_limited" as E,
) {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  c.header("Retry-After", String(seconds));
  return c.json({ error, retryAfter: seconds }, 429);
}

/**
 * A feature's own 429, made like the guard's: `Retry-After` (60 s when it gave none) and the
 * same seconds as `retryAfter` in the JSON body, keeping the feature's error code.
 */
export async function uniform429(response: Response): Promise<Response> {
  const header = Number(response.headers.get("Retry-After"));
  const seconds = Number.isFinite(header) && header > 0 ? Math.ceil(header) : DEFAULT_RETRY_AFTER;
  const headers = new Headers(response.headers);
  headers.set("Retry-After", String(seconds));
  let body: unknown = null;
  try {
    body = await response.clone().json();
  } catch {
    // Not JSON: keep the body as it is.
    return new Response(response.body, { status: 429, headers });
  }
  const merged =
    body && typeof body === "object" && !Array.isArray(body)
      ? { error: "rate_limited", ...body, retryAfter: seconds }
      : { error: "rate_limited", retryAfter: seconds };
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Response(JSON.stringify(merged), { status: 429, headers });
}

const isRead = (method: string) => method === "GET" || method === "HEAD" || method === "OPTIONS";

/**
 * API-token rules and abuse limits for /api/v1, from the policy table (lib/api-policy.ts):
 *
 * 1. API tokens: only operations that list a scope, and only with that scope; everything else
 *    (sign-in, Passkey, account security, token management, administration) refuses them;
 * 2. the policy limits of operations that send mail or create notifications, counted in
 *    PostgreSQL and shared by every replica; other operations are not counted here;
 * 3. every 429 carries Retry-After and `retryAfter`.
 *
 * Service callers (gateway agent, route service tokens, notification links) have their own
 * credentials and limits and are not counted here.
 */
export function apiGuard({
  db,
  config,
  authenticateRequest,
}: {
  db: Db;
  config: Config;
  authenticateRequest: (c: Context) => Promise<Authenticated | null>;
}): MiddlewareHandler {
  /**
   * One hit. If the shared store cannot count (the database is down), the request goes on:
   * whatever it does next needs the database too and fails there, with the right answer.
   */
  const count = (rule: Limit, subject: string) =>
    takeHit(db, rule, subject).catch(() => ({ over: false, windowEnd: new Date() }));

  return async (c, next) => {
    const method = c.req.method;
    if (agentOperations.has(method + " " + c.req.path)) return next();
    const matched = policyFor(method, c.req.path);
    const policy = matched?.policy;
    if (
      policy?.callers.length &&
      policy.callers.every((caller) => SERVICE_CALLERS.includes(caller))
    )
      return next();

    if (bearerToken(c) !== null && apiTokenValue(c) === null) {
      if (!policy?.callers.includes("cli")) return c.json({ error: "cli_not_allowed" }, 403);
      if (!(await authenticateRequest(c))) throw new InvalidBearerToken();
    }
    // 1. API tokens: valid, and allowed here.
    let tokenId: string | null = null;
    let tokenUser: string | null = null;
    if (apiTokenValue(c) !== null) {
      // Decided before any lookup: an operation that never takes tokens costs nothing to refuse.
      if (!policy?.scope || !policy.callers.includes("api_token"))
        return c.json({ error: "api_token_not_allowed" }, 403);
      const grant = await apiTokenOf(c, db, config);
      if (!grant) throw new InvalidBearerToken();
      tokenId = grant.id;
      tokenUser = grant.userId;
      if (!grant.scopes.includes(policy.scope)) {
        c.header("WWW-Authenticate", `Bearer error="insufficient_scope", scope="${policy.scope}"`);
        return c.json({ error: "insufficient_scope", scope: policy.scope }, 403);
      }
    }

    // 2. The operation's own limits that the guard counts: those on sending operations.
    let userId: Promise<string | null> | null = null;
    const user = () =>
      (userId ??= tokenUser
        ? Promise.resolve(tokenUser)
        : authenticateRequest(c)
            .then((auth) => auth?.user.id ?? null)
            .catch(() => null));
    for (const name of policy?.limits ?? []) {
      const rule = LIMITS[name];
      if (rule.enforce !== "policy") continue;
      const subject = await subjectOf(rule, c, config, user, matched?.params.id);
      // No one signed in: the handler answers 401, nothing to count.
      if (subject === null) continue;
      const hit = await count(rule, subject);
      if (hit.over) return tooManyRequests(c, (hit.windowEnd.getTime() - Date.now()) / 1000);
    }

    await next();

    // 3. Every 429 the same.
    if (c.res.status === 429) c.res = await uniform429(c.res);
    // What a script changed with an API token, beside the feature's own audit.
    if (tokenId && !isRead(method) && c.res.status < 400 && matched)
      await db.auditEvent
        .create({
          data: {
            actorId: tokenUser,
            action: "api_token.request",
            targetType: "api_token",
            targetId: tokenId,
            outcome: "success",
            detail: { operation: (matched as Matched).key, status: c.res.status },
          },
        })
        .catch(() => undefined);
  };
}

/** The subject a policy limit counts by, or null to skip it. */
async function subjectOf(
  rule: Limit,
  c: Context,
  config: Config,
  user: () => Promise<string | null>,
  routeId?: string,
): Promise<string | null> {
  switch (rule.key) {
    case "route":
      return routeId ?? null;
    case "ip":
      return sourceOf(c, config);
    case "site":
      return "all";
    case "user":
      return user();
    // Per typed account: only the feature knows it (sign-in protection).
    case "account":
      return null;
  }
}
