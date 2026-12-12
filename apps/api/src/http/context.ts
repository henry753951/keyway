import type { AccessTokenResolver } from "../features/cli-access/tokens.ts";
import type { Mailer } from "../lib/mail.ts";
import type { SignInProtection } from "../features/sign-in-protection/protection.ts";
import type { OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import {
  isApiTokenValue,
  resolveApiToken,
  type ApiTokenGrant,
} from "../features/api-tokens/tokens.ts";
import type { ApiScopeName } from "../lib/api-policy.ts";
import { clientInfo } from "../lib/device.ts";
import { sourceKey } from "../lib/rate-limit.ts";
import {
  isActiveSession,
  isRecentSignIn,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";

export type Authenticated = {
  user: NonNullable<Awaited<ReturnType<Db["user"]["findUnique"]>>>;
  roles: string[];
  sessionId: string;
  method: string;
  verifiedAt: Date;
  strongVerified?: boolean;
  recoveryRequired: boolean;
  /**
   * How the request proved who it is: the browser cookie, or a personal API token ("api_token":
   * never an administrator, never recently verified).
   */
  via: "cookie" | "api_token" | "bearer";
  /** For `via: "api_token"`: which token and what it may do. */
  apiToken?: { id: string; prefix: string; scopes: ApiScopeName[] };
};

/** Thrown for an `Authorization: Bearer kwp_…` value that is not a valid API token. */
export class InvalidBearerToken extends Error {}

/** The bearer value, when the request carries `Authorization: Bearer …`. */
export function bearerToken(c: Context): string | null {
  const header = c.req.header("authorization");
  if (!header || !/^Bearer(?:\s|$)/i.test(header)) return null;
  return header.slice(6).trim();
}

/** The five-minute recent-verification rule. A script's API token never counts as one. */
export function isRecentlyVerified(auth: Pick<Authenticated, "verifiedAt" | "via">): boolean {
  if (auth.via === "api_token") return false;
  return isRecentSignIn(auth.verifiedAt);
}

/** Never infer strength from a session's original sign-in method after re-verification. */
export function adminVerificationError(auth: Authenticated) {
  if (auth.via !== "cookie" || auth.recoveryRequired || !isRecentlyVerified(auth))
    return "recent_login_required";
  return auth.strongVerified === true ? null : "strong_factor_required";
}

/** The visitor's limiter key (an IPv4 address or an IPv6 /64). */
export function sourceOf(c: Context, config: Pick<Config, "TRUST_PROXY" | "TRUSTED_PROXY_IPS">) {
  return sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress);
}

/** API tokens are accepted on the JSON API only, never on sign-in pages, the IdP or the gateway. */
export const API_TOKEN_PATHS = /^\/api\/v1\//;

/** The request's API token value, when it carries one where API tokens are accepted. */
export function apiTokenValue(c: Context): string | null {
  const bearer = bearerToken(c);
  return bearer !== null && isApiTokenValue(bearer) && API_TOKEN_PATHS.test(c.req.path)
    ? bearer
    : null;
}

const apiTokenGrants = new WeakMap<Request, Promise<ApiTokenGrant | null>>();
/**
 * The request's API token, looked up once per request (the API guard and the route handler
 * both ask). Null when the request carries no API token or not a valid one.
 */
export function apiTokenOf(c: Context, db: Db, config: Config): Promise<ApiTokenGrant | null> {
  const value = apiTokenValue(c);
  if (!value) return Promise.resolve(null);
  let grant = apiTokenGrants.get(c.req.raw);
  if (!grant) {
    grant = resolveApiToken(db, value, sourceOf(c, config));
    apiTokenGrants.set(c.req.raw, grant);
  }
  return grant;
}

/** What every feature's routes receive from the app. */
export type RouteContext = {
  app: OpenAPIHono;
  db: Db;
  config: Config;
  /** Keyway's own origin; state-changing requests must come from it. */
  origin: string;
  /**
   * The request's signed-in person: from the session cookie, or from a personal API token
   * (`Authorization: Bearer kwp_…` on /api/v1, never with administrator rights).
   */
  authenticateRequest: (c: Context, allowRecovery?: boolean) => Promise<Authenticated | null>;
  clearSessionCookie: (c: Context) => void;
  /** Resend, or null when mail is not configured (email codes and invite emails are off). */
  mailer: Mailer | null;
  /** Sign-in protection: trusted networks, per-address blocks, Turnstile. */
  protection: SignInProtection;
};

/** An OpenAPI JSON body or response with the given schema. */
export const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

/** Session lookup and cookie clearing, bound to this deployment's database and origin. */
export function sessionHelpers(
  db: Db,
  config: Config,
  origin: string,
  resolveAccessToken?: AccessTokenResolver,
) {
  type SessionWhere = { tokenHash: string } | { id: string };
  async function load(
    where: SessionWhere,
    allowRecovery: boolean,
    via: Authenticated["via"],
  ): Promise<Authenticated | null> {
    const session = await db.session.findUnique({
      where,
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (!isActiveSession(session, allowRecovery)) return null;
    if (
      session.user.kind === "AUTOMATION" &&
      (via !== "bearer" ||
        !config.AUTOMATION_ENABLED ||
        session.authMethod !== "AUTOMATION_KEY" ||
        session.user.roles.some((x) => x.role.key === "admin"))
    )
      return null;
    const recoveryRequired = session.recoveryOnly || session.user.mfaRecoveryRequired;
    return {
      user: session.user,
      roles: recoveryRequired ? [] : session.user.roles.map((row) => row.role.key),
      sessionId: session.id,
      method: session.authMethod,
      verifiedAt: session.verifiedAt,
      strongVerified: session.strongVerified,
      recoveryRequired,
      via,
    };
  }

  /** Cookie-only lookup (a session token from the browser). */
  async function authenticate(
    token: string | undefined,
    allowRecovery = false,
  ): Promise<Authenticated | null> {
    if (!token) return null;
    return load({ tokenHash: sessionDigest(token) }, allowRecovery, "cookie");
  }

  async function authenticateRequest(
    c: Context,
    allowRecovery = false,
  ): Promise<Authenticated | null> {
    // With an API token, cookies are ignored: the request is the script, not the browser.
    if (apiTokenValue(c) !== null) return apiTokenAuth(c);
    const bearer = bearerToken(c);
    if (bearer !== null) {
      const grant = await resolveAccessToken?.(bearer);
      if (!grant) throw new InvalidBearerToken();
      const session = await load({ id: grant.sessionId }, false, "bearer");
      if (!session || session.user.id !== grant.userId) throw new InvalidBearerToken();
      await db.cliSession.updateMany({
        where: {
          sessionId: grant.sessionId,
          userId: grant.userId,
          OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(Date.now() - 60000) } }],
        },
        data: { lastUsedAt: new Date() },
      });
      return session;
    }
    return authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)), allowRecovery);
  }

  /** A personal API token acts as its owner, without administrator rights. */
  async function apiTokenAuth(c: Context): Promise<Authenticated> {
    const grant = await apiTokenOf(c, db, config);
    const user = grant
      ? await db.user.findUnique({
          where: { id: grant.userId },
          include: { roles: { include: { role: true } } },
        })
      : null;
    if (
      !grant ||
      !user ||
      user.kind !== "PERSON" ||
      user.status !== "ACTIVE" ||
      user.mfaRecoveryRequired
    )
      throw new InvalidBearerToken();
    const { roles, ...person } = user;
    return {
      user: person,
      roles: roles.map((row) => row.role.key).filter((key) => key !== "admin"),
      sessionId: `api-token:${grant.id}`,
      method: "API_TOKEN",
      // Never a recent verification (see isRecentlyVerified).
      verifiedAt: new Date(0),
      recoveryRequired: false,
      via: "api_token",
      apiToken: { id: grant.id, prefix: grant.prefix, scopes: grant.scopes },
    };
  }

  function clearSessionCookie(c: Context) {
    setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), "", {
      path: "/",
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "Lax",
      maxAge: 0,
    });
  }

  return { authenticate, authenticateRequest, clearSessionCookie };
}
