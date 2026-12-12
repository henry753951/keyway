import { createRoute, z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import type { RouteRecord } from "../app-routes/store.ts";
import { routeSuffixes, routeHost } from "../app-routes/suffixes.ts";
import {
  broadPattern,
  GLOBAL_MAX_STAY_SECONDS,
  guestSubject,
  normalizeEmail,
  parsePattern,
} from "./admission.ts";
import { guestMail } from "./mail.ts";
import type { GuestService } from "./service.ts";
import { reconcileGuestAdmissions, REQUEST_COOLDOWN_MS } from "./store.ts";

/**
 * 外部人員 of one route, for its owner and admins: the sign-in settings, allow/deny patterns, the
 * guest list (add, invite, expire, revoke, restore, sign out, remove) and access requests.
 * Every change is audited with the email (owners need to see who).
 */

const idParam = z.object({ id: z.uuid() });
const grantParam = z.object({ id: z.uuid(), grantId: z.uuid() });
const requestParam = z.object({ id: z.uuid(), requestId: z.uuid() });
const patternParam = z.object({ id: z.uuid(), patternId: z.uuid() });

export const externalSettingsSchema = z
  .object({
    requestAccess: z.boolean(),
    maxSessionSeconds: z.number().int().min(3600).max(GLOBAL_MAX_STAY_SECONDS),
    defaultSessionSeconds: z.number().int().min(0).max(GLOBAL_MAX_STAY_SECONDS),
    nameMode: z.enum(["OFF", "OPTIONAL", "REQUIRED"]),
    welcomeText: z.string().trim().max(500).nullable(),
    contactEmail: z.email().max(254).nullable(),
    defaultGrantDays: z.number().int().min(1).max(3650).nullable(),
  })
  .strict()
  .openapi("ExternalSettings");

const patternSchema = z
  .object({
    id: z.uuid(),
    effect: z.enum(["ALLOW", "DENY"]),
    pattern: z.string(),
    note: z.string().nullable(),
    /** Admits any subdomain (many organizations). */
    broad: z.boolean(),
  })
  .openapi("ExternalPattern");

export const externalsSchema = z
  .object({
    settings: externalSettingsSchema,
    patterns: z.array(patternSchema),
    counts: z.object({
      guests: z.number().int(),
      pending: z.number().int(),
      signedIn: z.number().int(),
    }),
  })
  .openapi("RouteExternals");

const guestSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string().nullable(),
    source: z.enum(["LIST", "PATTERN", "REQUEST", "INVITE"]),
    status: z.enum(["active", "expired", "revoked"]),
    expiresAt: z.iso.datetime().nullable(),
    lastSignInAt: z.iso.datetime().nullable(),
    /** App sessions signed in right now. */
    sessions: z.number().int(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("RouteGuest");

const requestSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string().nullable(),
    message: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("RouteAccessRequest");

const addGuestsSchema = z
  .object({
    emails: z.array(z.string().max(320)).min(1).max(500),
    /** Null never expires. */
    expiresAt: z.iso.datetime().nullable(),
    /** Email them an invitation with the app's address. */
    notify: z.boolean(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .openapi("AddRouteGuests");

const guestPatchSchema = z
  .object({
    expiresAt: z.iso.datetime().nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .openapi("UpdateRouteGuest");

type Manager = (
  c: Context,
) => Promise<
  | { readonly auth: Authenticated }
  | { readonly response: Response & TypedResponse<{ error: string }, 401 | 403, "json"> }
>;

export function registerExternalOwnerRoutes(
  { app, db, config }: RouteContext,
  helpers: {
    manager: Manager;
    manageableRoute: (
      tx: Prisma.TransactionClient | typeof db,
      auth: Authenticated,
      id: string,
    ) => Promise<RouteRecord | null>;
    guests: GuestService;
  },
): void {
  const suffixes = routeSuffixes(config);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
  };

  /** The signed-in manager and the route, or the answer that ends the request. */
  async function managed(c: Context, id: string) {
    const result = await helpers.manager(c);
    if ("response" in result) return result;
    const route = await helpers.manageableRoute(db, result.auth, id);
    if (!route) return { response: c.json({ error: "not_found" }, 404) } as const;
    if (!helpers.guests.available)
      return { response: c.json({ error: "guests_not_configured" }, 400) } as const;
    return { auth: result.auth, route } as const;
  }
  const audit = (
    tx: Prisma.TransactionClient | typeof db,
    actorId: string,
    action: string,
    routeId: string,
    detail: Prisma.InputJsonValue,
  ) =>
    tx.auditEvent.create({
      data: {
        actorId,
        action,
        targetType: "app_route",
        targetId: routeId,
        outcome: "success",
        detail,
      },
    });
  /** The route's link for the mail; null when it has no address (no mail with a link then). */
  const appUrl = (route: RouteRecord): string | null => {
    const host = suffixes && routeHost(suffixes, route);
    return host ? `https://${host}/` : null;
  };
  const dateText = (date: Date | null) =>
    date
      ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeZone: "Asia/Taipei" }).format(
          date,
        )
      : null;

  async function settingsOf(routeId: string) {
    const policy = await db.externalAccessPolicy.findUnique({
      where: { routeId },
      include: { patterns: { orderBy: { createdAt: "asc" } } },
    });
    const now = new Date();
    const [guests, pending, signedIn] = await Promise.all([
      db.externalGrant.count({
        where: { routeId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      }),
      db.externalAccessRequest.count({
        where: { routeId, status: "PENDING", expiresAt: { gt: now } },
      }),
      db.externalSession.count({ where: { routeId, expiresAt: { gt: now } } }),
    ]);
    return {
      settings: {
        requestAccess: policy?.requestAccess ?? false,
        maxSessionSeconds: policy?.maxSessionSeconds ?? 7 * 86_400,
        defaultSessionSeconds: policy?.defaultSessionSeconds ?? 86_400,
        nameMode: policy?.nameMode ?? "OPTIONAL",
        welcomeText: policy?.welcomeText ?? null,
        contactEmail: policy?.contactEmail ?? null,
        defaultGrantDays: policy?.defaultGrantDays ?? null,
      },
      patterns: (policy?.patterns ?? []).map((row) => ({
        id: row.id,
        effect: row.effect,
        pattern: row.pattern,
        note: row.note,
        broad: broadPattern(row.pattern),
      })),
      counts: { guests, pending, signedIn },
    };
  }
  /** The policy row a pattern hangs on, created with defaults when missing. */
  const ensurePolicy = (tx: Prisma.TransactionClient, routeId: string) =>
    tx.externalAccessPolicy.upsert({ where: { routeId }, create: { routeId }, update: {} });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/{id}/externals",
      request: { params: idParam },
      responses: { 200: json(externalsSchema), ...errors },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      return c.json(await settingsOf(result.route.id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/app-routes/{id}/externals",
      description: "External people's sign-in settings for the route; the stay is at most 30 days.",
      request: { params: idParam, body: json(externalSettingsSchema) },
      responses: { 200: json(externalsSchema), ...errors },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const data = {
        ...input,
        defaultSessionSeconds: Math.min(input.defaultSessionSeconds, input.maxSessionSeconds),
        welcomeText: input.welcomeText || null,
      };
      await db.$transaction(async (tx) => {
        await tx.externalAccessPolicy.upsert({
          where: { routeId: result.route.id },
          create: { routeId: result.route.id, ...data },
          update: data,
        });
        await audit(tx, result.auth.user.id, "guest.policy.change", result.route.id, data);
      });
      return c.json(await settingsOf(result.route.id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/externals/patterns",
      description:
        "Adds an allow or deny rule: `*@example.edu`, `*@*.example.edu` or one address. `*@*` and single-label domains are refused.",
      request: {
        params: idParam,
        body: json(
          z
            .object({
              effect: z.enum(["ALLOW", "DENY"]),
              pattern: z.string().max(254),
              note: z.string().trim().max(120).nullable().optional(),
            })
            .strict(),
        ),
      },
      responses: { 200: json(externalsSchema), 409: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const parsed = parsePattern(input.pattern);
      if ("problem" in parsed) return c.json({ error: parsed.problem }, 400);
      const outcome = await db.$transaction(async (tx) => {
        await ensurePolicy(tx, result.route.id);
        if ((await tx.externalEmailPattern.count({ where: { routeId: result.route.id } })) >= 100)
          return "too_many_patterns";
        const exists = await tx.externalEmailPattern.findUnique({
          where: {
            routeId_effect_pattern: {
              routeId: result.route.id,
              effect: input.effect,
              pattern: parsed.text,
            },
          },
        });
        if (exists) return "pattern_exists";
        await tx.externalEmailPattern.create({
          data: {
            routeId: result.route.id,
            effect: input.effect,
            pattern: parsed.text,
            note: input.note || null,
            createdById: result.auth.user.id,
          },
        });
        // A DENY rule narrows who may come in: guests it now shuts out lose their access at once.
        const ended =
          input.effect === "DENY"
            ? await reconcileGuestAdmissions(tx, result.route.id, {
                externalsEnabled: result.route.externalsEnabled,
              })
            : { grants: 0, sessions: 0 };
        await audit(tx, result.auth.user.id, "guest.pattern.change", result.route.id, {
          add: parsed.text,
          effect: input.effect,
          ...(ended.grants ? { removedGrants: ended.grants, endedSessions: ended.sessions } : {}),
        });
        return null;
      });
      if (outcome) return c.json({ error: outcome }, outcome === "pattern_exists" ? 409 : 400);
      return c.json(await settingsOf(result.route.id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/externals/patterns/{patternId}/delete",
      request: { params: patternParam },
      responses: { 200: json(externalsSchema), ...errors },
    }),
    async (c) => {
      const { id, patternId } = c.req.valid("param");
      const result = await managed(c, id);
      if ("response" in result) return result.response;
      const removed = await db.$transaction(async (tx) => {
        const row = await tx.externalEmailPattern.findFirst({
          where: { id: patternId, routeId: id },
        });
        if (!row) return false;
        await tx.externalEmailPattern.delete({ where: { id: row.id } });
        // Without this ALLOW rule, the guests it alone let in lose their access at once.
        const ended =
          row.effect === "ALLOW"
            ? await reconcileGuestAdmissions(tx, id, {
                externalsEnabled: result.route.externalsEnabled,
              })
            : { grants: 0, sessions: 0 };
        await audit(tx, result.auth.user.id, "guest.pattern.change", id, {
          remove: row.pattern,
          effect: row.effect,
          ...(ended.grants ? { removedGrants: ended.grants, endedSessions: ended.sessions } : {}),
        });
        return true;
      });
      if (!removed) return c.json({ error: "not_found" }, 404);
      return c.json(await settingsOf(id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/{id}/guests",
      description:
        "The guest list: everyone admitted, by invitation, approval, pattern or by hand.",
      request: {
        params: idParam,
        query: z.object({
          status: z.enum(["all", "active", "expiring", "expired", "revoked"]).default("all"),
          q: z.string().max(100).optional(),
        }),
      },
      responses: {
        200: json(z.object({ items: z.array(guestSchema) }).openapi("GuestList")),
        ...errors,
      },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      const { status, q } = c.req.valid("query");
      const now = new Date();
      const soon = new Date(now.getTime() + 7 * 86_400_000);
      const where: Prisma.ExternalGrantWhereInput = {
        routeId: result.route.id,
        ...(q ? { email: { contains: q.toLowerCase() } } : {}),
        ...(status === "active" && {
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        }),
        ...(status === "expiring" && { status: "ACTIVE", expiresAt: { gt: now, lte: soon } }),
        ...(status === "expired" && { status: "ACTIVE", expiresAt: { lte: now } }),
        ...(status === "revoked" && { status: "REVOKED" }),
      };
      const rows = await db.externalGrant.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 500,
        include: {
          person: { select: { displayName: true } },
          _count: { select: { sessions: { where: { expiresAt: { gt: now } } } } },
        },
      });
      return c.json(
        {
          items: rows.map((row) => ({
            id: row.id,
            email: row.email,
            name: row.person?.displayName ?? null,
            source: row.source,
            status:
              row.status === "REVOKED"
                ? ("revoked" as const)
                : row.expiresAt && row.expiresAt <= now
                  ? ("expired" as const)
                  : ("active" as const),
            expiresAt: row.expiresAt?.toISOString() ?? null,
            lastSignInAt: row.lastSignInAt?.toISOString() ?? null,
            sessions: row._count.sessions,
            note: row.note,
            createdAt: row.createdAt.toISOString(),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/guests",
      description:
        "Adds people to the guest list, or invites them (`notify`: an email with the app's address). Someone already listed keeps their entry; a revoked one stays revoked until restored.",
      request: { params: idParam, body: json(addGuestsSchema) },
      responses: {
        200: json(
          z
            .object({
              added: z.array(z.string()),
              existing: z.array(z.string()),
              invalid: z.array(z.string()),
              members: z.array(z.string()),
            })
            .openapi("GuestsAdded"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt <= new Date()) return c.json({ error: "invalid_expiry" }, 400);
      const invalid: string[] = [];
      const emails = new Set<string>();
      for (const raw of input.emails) {
        const email = normalizeEmail(raw);
        if (email) emails.add(email);
        else if (raw.trim()) invalid.push(raw.trim());
      }
      // Keyway accounts sign in as members; they are not added as guests.
      const memberRows = await db.user.findMany({
        where: { email: { in: [...emails], mode: "insensitive" } },
        select: { email: true },
      });
      const members = memberRows.map((row) => row.email.toLowerCase());
      for (const email of members) emails.delete(email);
      const { route } = result;
      const inviter = result.auth.user.displayName;
      const added: string[] = [];
      const existing: string[] = [];
      await db.$transaction(async (tx) => {
        // Concurrent invitations must not duplicate mail or revive revoked grants.
        const created = await tx.externalGrant.createManyAndReturn({
          data: [...emails].map((email) => ({
            routeId: route.id,
            email,
            subject: guestSubject(helpers.guests.keys.subject, route.id, email),
            source: input.notify ? ("INVITE" as const) : ("LIST" as const),
            expiresAt,
            note: input.note || null,
            createdById: result.auth.user.id,
          })),
          skipDuplicates: true,
          select: { email: true },
        });
        const inserted = new Set(created.map((row) => row.email));
        for (const email of emails) (inserted.has(email) ? added : existing).push(email);
        if (added.length)
          await audit(tx, result.auth.user.id, "guest.grant.add", route.id, {
            emails: added,
            invite: input.notify,
            expires: input.expiresAt ?? "never",
          });
      });
      const url = appUrl(route);
      if (input.notify && url)
        for (const email of added)
          helpers.guests.mail.push(
            email,
            guestMail.invited(route.application.name, inviter, url, dateText(expiresAt)),
          );
      return c.json({ added, existing, invalid, members }, 200);
    },
  );

  /** One grant of this route, changed in a transaction with its audit event. */
  async function changeGrant(
    c: Context,
    id: string,
    grantId: string,
    action: string,
    change: (
      tx: Prisma.TransactionClient,
      grant: { id: string; email: string; status: string },
      actorId: string,
    ) => Promise<unknown>,
  ) {
    const result = await managed(c, id);
    if ("response" in result) return result.response;
    const done = await db.$transaction(async (tx) => {
      const grant = await tx.externalGrant.findFirst({ where: { id: grantId, routeId: id } });
      if (!grant) return false;
      await change(tx, grant, result.auth.user.id);
      await audit(tx, result.auth.user.id, action, id, { email: grant.email });
      return true;
    });
    return done ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
  }

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/app-routes/{id}/guests/{grantId}",
      request: { params: grantParam, body: json(guestPatchSchema) },
      responses: { 200: json(okSchema), ...errors },
    }),
    (async (c: Context) => {
      const { id, grantId } = c.req.param() as { id: string; grantId: string };
      const input = guestPatchSchema.parse(await c.req.json());
      return changeGrant(c, id, grantId, "guest.grant.update", (tx, grant) =>
        tx.externalGrant.update({
          where: { id: grant.id },
          data: {
            ...(input.expiresAt !== undefined && {
              expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
            }),
            ...(input.note !== undefined && { note: input.note || null }),
          },
        }),
      );
    }) as never,
  );

  const grantAction = (
    suffix: "revoke" | "restore" | "sessions/revoke" | "delete",
    description: string,
    action: string,
    change: (
      tx: Prisma.TransactionClient,
      grant: { id: string },
      actorId: string,
    ) => Promise<unknown>,
  ) =>
    app.openapi(
      createRoute({
        method: "post",
        path: `/api/v1/admin/app-routes/{id}/guests/{grantId}/${suffix}`,
        description,
        request: { params: grantParam },
        responses: { 200: json(okSchema), ...errors },
      }),
      (async (c: Context) => {
        const { id, grantId } = c.req.param() as { id: string; grantId: string };
        return changeGrant(c, id, grantId, action, change);
      }) as never,
    );

  grantAction(
    "revoke",
    "Revokes the guest: signed out at once, and kept as a denial (a pattern cannot let them back in).",
    "guest.grant.revoke",
    async (tx, grant, actorId) => {
      await tx.externalSession.deleteMany({ where: { grantId: grant.id } });
      await tx.externalGrant.update({
        where: { id: grant.id },
        data: { status: "REVOKED", revokedAt: new Date(), revokedById: actorId },
      });
    },
  );
  grantAction("restore", "Lets a revoked guest in again.", "guest.grant.restore", (tx, grant) =>
    tx.externalGrant.update({
      where: { id: grant.id },
      data: { status: "ACTIVE", revokedAt: null, revokedById: null },
    }),
  );
  grantAction(
    "sessions/revoke",
    "Signs the guest out of this app on every device.",
    "guest.grant.sessions_revoke",
    (tx, grant) => tx.externalSession.deleteMany({ where: { grantId: grant.id } }),
  );
  grantAction(
    "delete",
    "Removes the entry (and its sessions). A pattern may let the person in again; revoke to keep them out.",
    "guest.grant.delete",
    (tx, grant) => tx.externalGrant.delete({ where: { id: grant.id } }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/{id}/access-requests",
      request: { params: idParam },
      responses: {
        200: json(z.object({ items: z.array(requestSchema) }).openapi("AccessRequestList")),
        ...errors,
      },
    }),
    async (c) => {
      const result = await managed(c, c.req.valid("param").id);
      if ("response" in result) return result.response;
      const rows = await db.externalAccessRequest.findMany({
        where: { routeId: result.route.id, status: "PENDING", expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "asc" },
        include: { person: true },
      });
      return c.json(
        {
          items: rows.map((row) => ({
            id: row.id,
            email: row.person.email,
            name: row.person.displayName,
            message: row.message,
            createdAt: row.createdAt.toISOString(),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/approve",
      description: "Adds the person to the guest list and emails them the app's address.",
      request: {
        params: requestParam,
        body: json(z.object({ expiresAt: z.iso.datetime().nullable().optional() }).strict()),
      },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const { id, requestId } = c.req.valid("param");
      const result = await managed(c, id);
      if ("response" in result) return result.response;
      const { route } = result;
      const policy = await db.externalAccessPolicy.findUnique({ where: { routeId: id } });
      const input = c.req.valid("json");
      const expiresAt =
        input.expiresAt !== undefined
          ? input.expiresAt && new Date(input.expiresAt)
          : policy?.defaultGrantDays
            ? new Date(Date.now() + policy.defaultGrantDays * 86_400_000)
            : null;
      if (expiresAt && expiresAt <= new Date()) return c.json({ error: "invalid_expiry" }, 400);
      const approved = await db.$transaction(async (tx) => {
        const request = await tx.externalAccessRequest.findFirst({
          where: { id: requestId, routeId: id, status: "PENDING" },
          include: { person: true },
        });
        if (!request) return null;
        const claimed = await tx.externalAccessRequest.deleteMany({
          where: { id: requestId, routeId: id, status: "PENDING", expiresAt: { gt: new Date() } },
        });
        if (!claimed.count) return null;
        const email = request.person.email;
        await tx.externalGrant.upsert({
          where: { routeId_email: { routeId: id, email } },
          create: {
            routeId: id,
            email,
            subject: guestSubject(helpers.guests.keys.subject, id, email),
            personId: request.personId,
            source: "REQUEST",
            expiresAt: expiresAt || null,
            note: request.message,
            createdById: result.auth.user.id,
          },
          update: {
            status: "ACTIVE",
            revokedAt: null,
            revokedById: null,
            expiresAt: expiresAt || null,
            personId: request.personId,
          },
        });
        await audit(tx, result.auth.user.id, "guest.request.approve", id, { email });
        return { email, expiresAt: expiresAt || null };
      });
      if (!approved) return c.json({ error: "not_found" }, 404);
      const url = appUrl(route);
      if (url)
        helpers.guests.mail.push(
          approved.email,
          guestMail.granted(route.application.name, url, dateText(approved.expiresAt)),
        );
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/decline",
      description: "Declines; the person may ask again after 7 days.",
      request: { params: requestParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const { id, requestId } = c.req.valid("param");
      const result = await managed(c, id);
      if ("response" in result) return result.response;
      const declined = await db.$transaction(async (tx) => {
        const request = await tx.externalAccessRequest.findFirst({
          where: { id: requestId, routeId: id, status: "PENDING" },
          include: { person: true },
        });
        if (!request) return null;
        const claimed = await tx.externalAccessRequest.updateMany({
          where: { id: requestId, routeId: id, status: "PENDING", expiresAt: { gt: new Date() } },
          data: {
            status: "DECLINED",
            decidedAt: new Date(),
            decidedById: result.auth.user.id,
            expiresAt: new Date(Date.now() + REQUEST_COOLDOWN_MS),
          },
        });
        if (!claimed.count) return null;
        await audit(tx, result.auth.user.id, "guest.request.decline", id, {
          email: request.person.email,
        });
        return request.person.email;
      });
      if (!declined) return c.json({ error: "not_found" }, 404);
      helpers.guests.mail.push(declined, guestMail.declined(result.route.application.name));
      return c.json({ ok: true as const }, 200);
    },
  );
}
