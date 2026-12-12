import { canManageApp, ownerCandidatesWhere, ownerRoleKey } from "../admin/app-access.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { tooManyRequests } from "../../http/api-guard.ts";
import type { SignInProtection } from "../sign-in-protection/protection.ts";
import { routeHost } from "../app-routes/suffixes.ts";
import { guestAccessRequested } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { GLOBAL_MAX_STAY_SECONDS, normalizeEmail, STAY_CHOICES } from "./admission.ts";
import type { FlowPayload } from "./flow-token.ts";
import type { GuestService, Next } from "./service.ts";
import { REQUEST_PENDING_MS, type GuestRoute } from "./store.ts";

/**
 * The sign-in chooser's API (Keyway origin; every POST is same-origin, as the app enforces):
 * who the app lets in, the emailed code and link, the name and request steps, and the guest's
 * own page (`/guest`). Answers about an address never depend on whether it may get in.
 */

const nextSchema = z
  .discriminatedUnion("next", [
    z.object({ next: z.literal("redirect"), url: z.url() }),
    z.object({ next: z.literal("name"), f: z.string().optional(), required: z.boolean() }),
    z.object({
      next: z.literal("request"),
      f: z.string().optional(),
      status: z.enum(["none", "pending", "declined"]),
    }),
    z.object({ next: z.literal("denied") }),
    z.object({ next: z.literal("member_email") }),
  ])
  .openapi("GuestNext");
const flowField = z.string().min(20).max(6000);
const stayField = z
  .number()
  .int()
  .min(0)
  .max(GLOBAL_MAX_STAY_SECONDS)
  .openapi({ description: "Seconds to stay signed in; 0 is 「只在這次」." });

const signInInfoSchema = z
  .object({
    app: z.object({ name: z.string(), host: z.string(), entryId: z.uuid() }),
    audiences: z.object({ members: z.boolean(), externals: z.boolean() }),
    /** The visitor may go back without signing in (免登入, or the app's own login link). */
    optional: z.boolean(),
    returnUrl: z.string(),
    /** Where 「Keyway 成員」 goes. */
    memberLoginUrl: z.string(),
    welcomeText: z.string().nullable(),
    contactEmail: z.string().nullable(),
    nameMode: z.enum(["OFF", "OPTIONAL", "REQUIRED"]),
    stay: z.object({ choices: z.array(z.number().int()), default: z.number().int() }),
    /** Already signed in as a guest on this browser. */
    guest: z.object({ email: z.string(), name: z.string().nullable() }).nullable(),
  })
  .openapi("GuestSignInInfo");

const linkInfoSchema = z
  .object({
    app: z.string(),
    email: z.string(),
    /** Opened in the browser that asked for it; elsewhere it never signs in. */
    sameBrowser: z.boolean(),
    stay: z.object({ choices: z.array(z.number().int()), default: z.number().int() }),
  })
  .openapi("GuestLinkInfo");

const guestMeSchema = z
  .object({
    email: z.string(),
    name: z.string().nullable(),
    expiresAt: z.iso.datetime(),
    persistent: z.boolean(),
    apps: z.array(
      z.object({ name: z.string(), url: z.string(), expiresAt: z.iso.datetime().nullable() }),
    ),
  })
  .openapi("GuestMe");

const codeErrorSchema = z
  .object({
    error: z.enum([
      "invalid_code",
      "code_expired",
      "too_many_attempts",
      "invalid_flow",
      "rate_limited",
    ]),
    remaining: z.number().int().optional(),
  })
  .openapi("GuestCodeError");

/** The stay options a route offers: 只在這次, then 1, 7, 30 days up to its maximum. */
const stayOf = (route: GuestRoute) => {
  const choices = STAY_CHOICES.filter((value) => value <= route.policy.maxSessionSeconds);
  const wanted = route.policy.defaultSessionSeconds;
  return {
    choices: [...choices],
    default: choices.includes(wanted as (typeof STAY_CHOICES)[number])
      ? wanted
      : (choices.at(-1) ?? 0),
  };
};

export function registerGuestSignInRoutes(
  app: OpenAPIHono,
  db: Db,
  config: Config,
  guests: GuestService,
  protection: SignInProtection,
): void {
  /** The flow and its route, when both are current and the route takes external people. */
  async function opened(token: string) {
    if (!guests.available) return null;
    const flow = guests.readFlow(token);
    const route = flow && (await guests.route(flow.routeId));
    if (!flow || !route || !route.enabled || !route.externalsEnabled) return null;
    // A signed flow may predate a hostname change. Never redirect to the former host.
    if (new URL(flow.returnTo).host !== route.host) return null;
    return { flow, route };
  }

  /** After the email is proven by a code or a link. */
  async function proven(
    c: Context,
    email: string,
    route: GuestRoute,
    flow: FlowPayload,
    stay: number,
  ): Promise<Next> {
    const session = await guests.signIn(c, email, route, stay);
    if (!session) return { next: "member_email" };
    protection.rememberDevice(c);
    return guests.proceed(session, route, flow, true);
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/gateway/sign-in",
      description: "What the sign-in chooser shows for a flow token.",
      request: { query: z.object({ f: flowField }) },
      responses: { 200: json(signInInfoSchema), 400: json(errorSchema) },
    }),
    async (c) => {
      const { f } = c.req.valid("query");
      const current = await opened(f);
      if (!current) return c.json({ error: "invalid_flow" }, 400);
      const { flow, route } = current;
      const resume = new URL("/api/v1/gateway/authorize", config.PUBLIC_ORIGIN);
      resume.searchParams.set("route", route.id);
      resume.searchParams.set("returnTo", flow.returnTo);
      resume.searchParams.set("state", flow.state);
      const session = await guests.session(c);
      return c.json(
        {
          app: { name: route.name, host: route.host, entryId: route.appId },
          audiences: { members: route.membersEnabled, externals: route.externalsEnabled },
          optional: flow.optional,
          returnUrl: flow.returnTo,
          memberLoginUrl: `/login?returnTo=${encodeURIComponent(resume.href)}`,
          welcomeText: route.policy.welcomeText,
          contactEmail: route.policy.contactEmail,
          nameMode: route.policy.nameMode,
          stay: stayOf(route),
          guest: session ? { email: session.person.email, name: session.person.displayName } : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway/sign-in/external/start",
      description:
        "Sends a code and a link to the email, or a neutral notice when it cannot get in. The answer is the same either way, also when this address must wait. With Turnstile on, send the token in `X-Keyway-Challenge` (403 `challenge_required` without one).",
      request: { body: json(z.object({ f: flowField, email: z.string().max(320) }).strict()) },
      responses: {
        200: json(
          z.object({ ok: z.literal(true), resendAfter: z.number().int() }).openapi("GuestCodeSent"),
        ),
        400: json(errorSchema),
        403: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const found = await opened(input.f);
      if (!found) return c.json({ error: "invalid_flow" }, 400);
      const email = normalizeEmail(input.email);
      if (!email) return c.json({ error: "invalid_email" }, 400);
      const verdict = await protection.check(c, { rule: "guestStart", action: "guest_sign_in" });
      if (!verdict.ok && verdict.reason === "challenge")
        return c.json({ error: "challenge_required" }, 403);
      // Blocked: the same answer and no mail; the page says a code may not come after too
      // many tries.
      if (!verdict.ok || (await protection.accountBlocked(email)))
        return c.json({ ok: true as const, resendAfter: 60 }, 200);
      const now = Date.now();
      const since = (ms: number) => ({ gte: new Date(now - ms) });
      const [global, perRoute, perEmailDay, perEmailMinute] = await Promise.all([
        db.externalSignInFlow.count({ where: { createdAt: since(3_600_000) } }),
        db.externalSignInFlow.count({
          where: { routeId: found.route.id, createdAt: since(3_600_000) },
        }),
        db.externalSignInFlow.count({ where: { email, createdAt: since(86_400_000) } }),
        db.externalSignInFlow.count({ where: { email, createdAt: since(60_000) } }),
      ]);
      // Overall limits are not about the address, so they may say so.
      if (global >= 1000 || perRoute >= 200) return c.json({ error: "mail_unavailable" }, 429);
      const browserHash = guests.newBrowserFlow(c);
      // Per address: quietly nothing more, with the same answer.
      if (perEmailDay < 5 && perEmailMinute === 0) {
        await guests.sendCode(found.route, email, browserHash, input.f);
        await db.auditEvent.create({
          data: {
            action: "guest.code_requested",
            targetType: "app_route",
            targetId: found.route.id,
            outcome: "success",
            detail: { domain: email.slice(email.lastIndexOf("@") + 1) },
          },
        });
      }
      // Per address beyond that: quietly nothing, with the same answer. An earlier flow stays
      // bound to the browser that asked for it.
      return c.json({ ok: true as const, resendAfter: 60 }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway/sign-in/external/verify",
      request: {
        body: json(z.object({ f: flowField, code: z.string().max(12), stay: stayField }).strict()),
      },
      responses: { 200: json(nextSchema), 400: json(codeErrorSchema), 429: json(codeErrorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const found = await opened(input.f);
      if (!found) return c.json({ error: "invalid_flow" as const }, 400);
      const verdict = await protection.check(c, { rule: "guestCheck" });
      if (!verdict.ok) return tooManyRequests(c, verdict.retryAfter);
      const browser = guests.browserFlow(c);
      if (!browser) return c.json({ error: "code_expired" as const }, 400);
      const checked = await guests.checkCode(found.route.id, browser, input.f, input.code.trim());
      if ("error" in checked) {
        if (checked.error === "too_many_attempts")
          return c.json({ error: "too_many_attempts" as const }, 429);
        return c.json(
          checked.error === "invalid_code"
            ? { error: "invalid_code" as const, remaining: checked.remaining }
            : { error: "code_expired" as const },
          400,
        );
      }
      return c.json(await proven(c, checked.email, found.route, found.flow, input.stay), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/gateway/sign-in/link",
      description:
        "The emailed link's page. Reading it changes nothing (mail scanners open links).",
      request: { query: z.object({ token: z.string().max(64) }) },
      responses: { 200: json(linkInfoSchema), 400: json(errorSchema) },
    }),
    async (c) => {
      const flow = guests.available ? await guests.linkFlow(c.req.valid("query").token) : null;
      const route = flow && (await opened(flow.flow))?.route;
      if (!flow || !route) return c.json({ error: "link_expired" }, 400);
      return c.json(
        {
          app: route.name,
          email: flow.email,
          sameBrowser: guests.browserFlow(c) === flow.browserHash,
          stay: stayOf(route),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway/sign-in/external/link",
      description: "Continues with the emailed link; only in the browser that asked for it.",
      request: { body: json(z.object({ token: z.string().max(64), stay: stayField }).strict()) },
      responses: {
        200: json(nextSchema),
        400: json(errorSchema),
        403: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const verdict = await protection.check(c, { rule: "guestCheck" });
      if (!verdict.ok) return tooManyRequests(c, verdict.retryAfter);
      const flow = guests.available ? await guests.linkFlow(input.token) : null;
      if (!flow) return c.json({ error: "link_expired" }, 400);
      // Never across devices: a link someone else forwards cannot sign this browser in.
      if (guests.browserFlow(c) !== flow.browserHash)
        return c.json({ error: "other_browser" }, 403);
      const found = await opened(flow.flow);
      if (!found) return c.json({ error: "link_expired" }, 400);
      const spent = await guests.consume(flow.id, flow.email, flow.flow);
      if ("error" in spent) return c.json({ error: "link_expired" }, 400);
      const result = await proven(c, flow.email, found.route, found.flow, input.stay);
      if (result.next === "name" || result.next === "request")
        return c.json({ ...result, f: flow.flow }, 200);
      return c.json(result, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway/sign-in/external/continue",
      description:
        "For a guest already signed in on this browser: into the app, the name step or the request step. With `name`, saves it first (null skips an optional name).",
      request: {
        body: json(
          z
            .object({ f: flowField, name: z.string().trim().min(1).max(80).nullable().optional() })
            .strict(),
        ),
      },
      responses: { 200: json(nextSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const found = await opened(input.f);
      if (!found) return c.json({ error: "invalid_flow" }, 400);
      let session = await guests.session(c);
      if (!session) return c.json({ error: "unauthorized" }, 401);
      if (input.name) {
        await db.externalPerson.update({
          where: { id: session.personId },
          data: { displayName: input.name },
        });
        session = { ...session, person: { ...session.person, displayName: input.name } };
      }
      return c.json(await guests.proceed(session, found.route, found.flow, false), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway/sign-in/external/request",
      description: "Asks the app owner for access, or the administrators when no owner can decide.",
      request: {
        body: json(
          z.object({ f: flowField, message: z.string().trim().max(500).nullable() }).strict(),
        ),
      },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const found = await opened(input.f);
      if (!found || !found.route.policy.requestAccess)
        return c.json({ error: "invalid_flow" }, 400);
      const session = await guests.session(c);
      if (!session) return c.json({ error: "unauthorized" }, 401);
      // Signed in, so the wait can be said plainly; no human check (that was the code step).
      const verdict = await protection.check(c, { rule: "accessRequest" });
      if (!verdict.ok) return tooManyRequests(c, verdict.retryAfter);
      const { route } = found;
      const now = new Date();
      const outcome = await db.$transaction(async (tx) => {
        const existing = await tx.externalAccessRequest.findUnique({
          where: { routeId_personId: { routeId: route.id, personId: session.personId } },
        });
        if (existing && existing.expiresAt > now)
          return existing.status === "PENDING" ? "pending" : "cooldown";
        if (
          (await tx.externalAccessRequest.count({
            where: { routeId: route.id, status: "PENDING" },
          })) >= 50
        )
          return "full";
        const request = await tx.externalAccessRequest.upsert({
          where: { routeId_personId: { routeId: route.id, personId: session.personId } },
          create: {
            routeId: route.id,
            personId: session.personId,
            message: input.message || null,
            expiresAt: new Date(now.getTime() + REQUEST_PENDING_MS),
          },
          update: {
            message: input.message || null,
            status: "PENDING",
            decidedAt: null,
            decidedById: null,
            expiresAt: new Date(now.getTime() + REQUEST_PENDING_MS),
          },
        });
        // Re-read ownership inside the transaction. Team membership alone never grants
        // permission to see an applicant's address.
        const appRecord = await tx.application.findUniqueOrThrow({
          where: { id: route.appId },
          select: {
            ownerId: true,
            ownerRoleId: true,
            ownerRole: ownerRoleKey,
            appRoute: { select: { zone: true } },
            slug: true,
            oidcClientId: true,
          },
        });
        const candidates =
          appRecord.ownerId || appRecord.ownerRoleId
            ? await tx.user.findMany({
                where: {
                  ...ownerCandidatesWhere(),
                  mfaRecoveryRequired: false,
                  AND: appRecord.ownerId
                    ? { id: appRecord.ownerId }
                    : { roles: { some: { roleId: appRecord.ownerRoleId! } } },
                },
                select: { id: true, roles: { select: { role: ownerRoleKey } } },
                orderBy: { id: "asc" },
              })
            : [];
        const owners = candidates
          .filter(
            (user) =>
              (appRecord.appRoute?.zone !== "INFRA" ||
                user.roles.some((row) => row.role.key === "admin")) &&
              canManageApp(
                config,
                { user, roles: user.roles.map(({ role }) => role.key) },
                appRecord,
              ),
          )
          .map((user) => user.id);
        await notify(tx, guestAccessRequested, {
          recipients: owners.length ? owners : await adminRecipients(tx),
          subject: { type: "guest_request", id: request.id },
          data: {
            app: route.name,
            email: session.person.email,
            name: session.person.displayName,
            entryId: route.appId,
            console: owners.length === 0,
          },
          dedupeKey: `guest_request:${request.id}:${request.createdAt.getTime()}`,
        });
        await tx.auditEvent.create({
          data: {
            action: "guest.request.create",
            targetType: "app_route",
            targetId: route.id,
            outcome: "success",
            detail: { email: session.person.email },
          },
        });
        return "created";
      });
      if (outcome === "created" || outcome === "pending") return c.json({ ok: true as const }, 200);
      return c.json({ error: outcome === "full" ? "too_many_requests" : "request_cooldown" }, 409);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/guest/me",
      description: "The external person signed in on this browser, and the apps they may open.",
      responses: { 200: json(guestMeSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const session = guests.available ? await guests.session(c) : null;
      if (!session) return c.json({ error: "unauthorized" }, 401);
      const now = new Date();
      const grants = await db.externalGrant.findMany({
        where: {
          personId: session.personId,
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          route: { enabled: true, externalsEnabled: true },
        },
        include: { route: { include: { application: { select: { name: true } } } } },
        orderBy: { createdAt: "asc" },
      });
      return c.json(
        {
          email: session.person.email,
          name: session.person.displayName,
          expiresAt: session.expiresAt.toISOString(),
          persistent: session.persistent,
          apps: grants
            .filter((grant) => routeHost(guests.suffixes, grant.route))
            .map((grant) => ({
              name: grant.route.application.name,
              url: `https://${routeHost(guests.suffixes, grant.route)}/`,
              expiresAt: grant.expiresAt?.toISOString() ?? null,
            })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/guest/sign-out",
      description: "Signs the guest out here and in every app they opened from this sign-in.",
      responses: { 200: json(okSchema) },
    }),
    async (c) => {
      await guests.signOut(c);
      return c.json({ ok: true as const }, 200);
    },
  );
}
