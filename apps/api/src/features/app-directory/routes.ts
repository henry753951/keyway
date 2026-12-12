import { createHash } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { every, type ScheduledJob } from "../../lib/schedule.ts";
import { routeHost, routeSuffixes } from "../app-routes/suffixes.ts";
import { flushOpened } from "../directory/opened.ts";
import { authenticateAppToken, DirectoryMeter } from "./auth.ts";
import {
  appUserSchema,
  directoryRoute,
  eligibleMembers,
  findMember,
  type AppUser,
  type DirectoryRoute,
} from "./directory.ts";

/**
 * The app directory API: an app asks Keyway about the people who may use it, with its own
 * route's service token (DIRECTORY scope). Keyway origin, outside the gateway; never on the
 * request path of the app itself.
 */

const meter = new DirectoryMeter();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** External people (gateway access v2 phase 3) plug in here. */
export type GuestDirectory = {
  find: (
    db: Db,
    route: DirectoryRoute,
    by: { sub: string } | { email: string },
  ) => Promise<AppUser | null>;
  list: (
    db: Db,
    route: DirectoryRoute,
    options: { after: string | null; limit: number; updatedSince: Date | null },
  ) => Promise<AppUser[]>;
};
const noGuests: GuestDirectory = { find: async () => null, list: async () => [] };

const appSchema = z
  .object({
    app: z.object({ id: z.uuid(), name: z.string(), host: z.string() }),
    members: z.boolean(),
    audiences: z.object({ members: z.boolean(), externals: z.boolean() }),
    scopes: z.array(z.string()),
    token: z.object({
      id: z.uuid(),
      rotatedAt: z.iso.datetime().nullable(),
      previousValidUntil: z.iso.datetime().nullable(),
    }),
  })
  .openapi("AppDirectoryApp");
const lookupSchema = z
  .object({
    subs: z.array(z.string().max(64)).max(100).optional(),
    emails: z.array(z.string().max(254)).max(100).optional(),
  })
  .strict()
  .openapi("AppDirectoryLookup");
const lookupResultSchema = z
  .object({ users: z.array(appUserSchema), notFound: z.array(z.string()) })
  .openapi("AppDirectoryLookupResult");
const listSchema = z
  .object({ users: z.array(appUserSchema), nextCursor: z.string().nullable() })
  .openapi("AppDirectoryUsers");
const invalid = z.object({ error: z.literal("invalid_token") });

export function registerAppDirectoryRoutes(
  { app, db, config }: RouteContext,
  guests: GuestDirectory = noGuests,
): void {
  const suffixes = routeSuffixes(config);
  const errors = {
    401: json(invalid),
    404: json(errorSchema),
    429: json(errorSchema),
  };

  /** The caller and its route, or the answer that ends the request. */
  async function caller(c: Context, lookups = 0) {
    const token = await authenticateAppToken(db, c);
    const route = token && (await directoryRoute(db, token.routeId));
    if (!token || !route)
      return { response: c.json({ error: "invalid_token" as const }, 401) } as const;
    const wait = meter.take(token.tokenId, token.rate);
    if (wait) {
      c.header("Retry-After", String(wait));
      return { response: c.json({ error: "rate_limited" }, 429) } as const;
    }
    meter.count(token.tokenId, lookups);
    return { token, route } as const;
  }

  /** JSON with a strong ETag; a matching If-None-Match answers 304 (it still counted). */
  function cached<T>(c: Context, body: T) {
    const text = JSON.stringify(body);
    const etag = `"${createHash("sha256").update(text).digest("base64url").slice(0, 32)}"`;
    c.header("Cache-Control", "private, max-age=30, must-revalidate");
    c.header("Vary", "Authorization");
    c.header("ETag", etag);
    if (c.req.header("if-none-match") === etag) return c.body(null, 304);
    return c.body(text, 200, { "content-type": "application/json" });
  }

  const find = (route: DirectoryRoute, sub: string) =>
    UUID.test(sub)
      ? findMember(db, route, { id: sub.toLowerCase() })
      : sub.startsWith("external:")
        ? guests.find(db, route, { sub })
        : Promise.resolve(null);
  const findByEmail = async (route: DirectoryRoute, email: string) =>
    (await findMember(db, route, { email })) ?? (await guests.find(db, route, { email }));

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/me",
      description: "The app this service token belongs to, who may sign in to it, and the token.",
      responses: { 200: json(appSchema), ...errors },
    }),
    async (c) => {
      const result = await caller(c);
      if ("response" in result) return result.response;
      const { token, route } = result;
      return c.json(
        {
          app: {
            id: route.id,
            name: route.name,
            host: suffixes ? routeHost(suffixes, route) : route.hostnameLabel,
          },
          members: route.membersEnabled,
          audiences: { members: route.membersEnabled, externals: route.externalsEnabled },
          scopes: token.scopes,
          token: {
            id: token.tokenId,
            rotatedAt: token.rotatedAt?.toISOString() ?? null,
            previousValidUntil: token.previousValidUntil?.toISOString() ?? null,
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/me/users/{sub}",
      description:
        "One person by `sub` (the identity header's). 404 when they cannot open the app and it has not seen them in the last 90 days, exactly as for an unknown `sub`.",
      request: { params: z.object({ sub: z.string().max(64) }) },
      responses: { 200: json(appUserSchema), 304: { description: "Unchanged" }, ...errors },
    }),
    // A 304 (If-None-Match) has no typed body, so the handler is typed by hand.
    (async (c: Context) => {
      const result = await caller(c, 1);
      if ("response" in result) return result.response;
      const user = await find(result.route, c.req.param("sub") ?? "");
      return user ? cached(c, user) : c.json({ error: "not_found" }, 404);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/apps/me/users/lookup",
      description:
        "Up to 100 `sub`s and 100 emails in one request (counts as one). Emails match only people in scope.",
      request: { body: json(lookupSchema) },
      responses: { 200: json(lookupResultSchema), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const subs = [...new Set(input.subs ?? [])];
      const emails = [...new Set((input.emails ?? []).map((email) => email.toLowerCase()))];
      const result = await caller(c, subs.length + emails.length);
      if ("response" in result) return result.response;
      const users: AppUser[] = [];
      const notFound: string[] = [];
      for (const sub of subs) {
        const user = await find(result.route, sub);
        if (user) users.push(user);
        else notFound.push(sub);
      }
      for (const email of emails) {
        const user = await findByEmail(result.route, email);
        if (user && !users.some((known) => known.sub === user.sub)) users.push(user);
        else if (!user) notFound.push(email);
      }
      return c.json({ users, notFound }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/me/users",
      description:
        "Everyone who can open the app now, by `sub`, up to 200 at a time. `updatedSince` lists only people whose details changed since then.",
      request: {
        query: z.object({
          cursor: z
            .union([z.string().regex(UUID), z.string().regex(/^external:[a-z2-7]{26}$/)])
            .optional(),
          updatedSince: z.iso.datetime().optional(),
          limit: z.coerce.number().int().min(1).max(200).default(100),
        }),
      },
      responses: { 200: json(listSchema), 304: { description: "Unchanged" }, ...errors },
    }),
    // A 304 (If-None-Match) has no typed body, so the handler is typed by hand.
    (async (c: Context) => {
      const result = await caller(c);
      if ("response" in result) return result.response;
      const query = new URL(c.req.url).searchParams;
      const limit = Math.min(200, Math.max(1, Number(query.get("limit") ?? 100) || 100));
      const after = query.get("cursor");
      const since = query.get("updatedSince");
      const options = {
        after,
        limit: limit + 1,
        updatedSince: since && !Number.isNaN(Date.parse(since)) ? new Date(since) : null,
      };
      // Page members first, then guests. A guest cursor never enters a UUID predicate.
      const members = after?.startsWith("external:")
        ? []
        : await eligibleMembers(db, result.route, options);
      const rest =
        members.length > limit
          ? []
          : await guests.list(db, result.route, {
              ...options,
              after: after?.startsWith("external:") ? after : null,
              limit: limit + 1 - members.length,
            });
      const page = [...members, ...rest];
      const users = page.slice(0, limit);
      return cached(c, {
        users,
        nextCursor: page.length > limit ? users.at(-1)!.sub : null,
      });
    }) as never,
  );
}

/** Writes what is collected in memory now (tests, shutdown). */
export async function flushDirectoryUsage(db: Db): Promise<void> {
  await Promise.all([flushOpened(db), meter.flush(db)]);
}

/**
 * Writes directory usage: "last opened" times every few seconds, token use counts (with one
 * aggregated audit event per token) once a minute, and both once more on shutdown.
 */
export function startDirectoryUsage(db: Db): ScheduledJob {
  const jobs = [
    every("Directory opened", 5_000, () => flushOpened(db)),
    every("App directory usage", 60_000, () => meter.flush(db)),
  ];
  return {
    wake() {
      for (const job of jobs) job.wake();
    },
    async stop() {
      await Promise.all(jobs.map((job) => job.stop()));
      await flushDirectoryUsage(db);
    },
  };
}
