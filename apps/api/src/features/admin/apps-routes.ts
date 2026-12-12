import {
  appSection,
  listOwner,
  ownerRoleView,
  ownerView,
  roleName,
} from "../directory/sections.ts";
import { CLI_CLIENT_ID } from "../cli-access/client.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { randomBytes, randomUUID } from "node:crypto";
import {
  adminAppSchema,
  ownerCandidatesSchema,
  appPositionSchema,
  appCategoriesSchema,
  appSchema,
  createAppSchema,
  errorSchema,
  okSchema,
  updateAppSchema,
} from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import type { Config } from "../../lib/config.ts";
import { linkable } from "../app-routes/sso-link.ts";
import {
  canUseLabServices,
  type AppActor,
  type NextOwner,
  LAB_OWNER_ROLE,
  ownerCandidatesWhere,
  ownerRoleCandidatesWhere,
  ownerChangeError,
  ownerColumns,
  ownerDetail,
  roleHolders,
  lockAppOwnerPair,
  ownsApp,
  myAppsWhere,
  isReservedApp,
  manageableAppsWhere,
  requireAppAccess,
} from "./app-access.ts";
import { sharedCategories } from "./app-categories.ts";
import { iconPresetView, linkInclude, linkView } from "../application-links/routes.ts";
import { prepareSettings, SsoError } from "../application-sso/settings.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { appOwnerTransferred } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";

/** HTTPS (HTTP only on this machine), without credentials, query or fragment. */
function isAllowedAppUrl(value: string): boolean {
  const url = new URL(value);
  return (
    ["https:", "http:"].includes(url.protocol) &&
    (url.protocol === "https:" || ["127.0.0.1", "localhost"].includes(url.hostname)) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
}

type AppRecord = Prisma.ApplicationGetPayload<{
  include: {
    roles: { include: { role: true } };
    directoryRoles: { include: { role: true } };
    appRoute: { select: { id: true; zone: true; ssoApplicationId: true } };
    ssoRoute: { select: { applicationId: true; zone: true } };
    owner: typeof ownerView;
    ownerRole: typeof ownerRoleView;
    links: typeof linkInclude;
    icon: { select: { presetIcon: true; presetColor: true } };
  };
}>;
const appRelations = {
  roles: { include: { role: true } },
  directoryRoles: { include: { role: true } },
  appRoute: { select: { id: true, zone: true, ssoApplicationId: true } },
  ssoRoute: { select: { applicationId: true, zone: true } },
  owner: ownerView,
  ownerRole: ownerRoleView,
  links: linkInclude,
  icon: { select: { presetIcon: true, presetColor: true } },
} as const;
/**
 * The listed apps sharing `id`'s 應用目錄 section (appSection), in their current order: the
 * same public category, or 成員的應用, or 未分類. A route's sign-in app is not listed on its own.
 */
async function sectionPeers(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<{ id: string; sortOrder: number }[] | null> {
  const target = await tx.application.findUnique({
    where: { id },
    select: { category: true, owner: ownerView, ownerRole: ownerRoleView },
  });
  if (!target) return null;
  const section = appSection(target);
  const candidates = await tx.application.findMany({
    where: {
      OR: [{ listed: true }, { id }],
      ssoRoute: { is: null },
      ...(section === "category" ? { category: target.category } : {}),
    },
    select: {
      id: true,
      name: true,
      sortOrder: true,
      category: true,
      owner: ownerView,
      ownerRole: ownerRoleView,
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
  });
  return candidates
    .filter((app) => appSection(app) === section)
    .map(({ id: peer, sortOrder }) => ({ id: peer, sortOrder }));
}

/** Apps owned elsewhere: the NAS settings (slug "nas") or an app route. */
const managedBy = (record: Pick<AppRecord, "slug" | "appRoute">) =>
  record.slug === "nas" ? ("nas" as const) : record.appRoute ? ("app-route" as const) : null;
/** An app as the catalog shows it to `auth`; `mine`: it is theirs (`ownsApp`), not only manageable. */
const adminView = (record: AppRecord, config: Config, auth: AppActor) => ({
  managedBy: managedBy(record),
  id: record.id,
  slug: record.slug,
  name: record.name,
  description: record.description,
  category: record.category,
  type: record.type,
  url: record.url,
  enabled: record.enabled,
  listed: record.listed,
  requiresNasAccount: record.requiresNasAccount,
  oidcClientId: record.oidcClientId,
  roles: record.roles.map((row) => row.role.key),
  directoryRoles: record.directoryRoles.map((row) => row.role.key),
  sortOrder: record.sortOrder,
  iconId: record.iconId,
  iconPreset: iconPresetView(record.icon),
  owner: listOwner(record),
  mine: ownsApp(auth, record),
  section: appSection(record),
  maintenance:
    record.maintenanceReason === null
      ? null
      : {
          reason: record.maintenanceReason,
          alternativeUrl: record.maintenanceAlternativeUrl,
        },
  links: record.links.map(linkView),
  ssoApplicationId: record.appRoute?.ssoApplicationId ?? null,
  routeApplicationId: record.ssoRoute?.applicationId ?? null,
  linkable: linkable(config, record),
  updatedAt: record.updatedAt.toISOString(),
});

/** The app directory: list, create drafts, edit, enable and disable. */
export function registerAdminAppRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  async function knownTeams(keys: string[]) {
    const teams = [...new Set(keys.filter((key) => key.startsWith("team:")))];
    return (
      teams.length === 0 ||
      (await db.role.count({ where: { team: true, key: { in: teams } } })) === teams.length
    );
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps",
      request: { body: json(createAppSchema) },
      responses: {
        201: json(appSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const admin = hasAdminRole(auth);
      const input = c.req.valid("json");
      if (!(await knownTeams([...input.roles, ...(input.directoryRoles ?? [])])))
        return c.json({ error: "unknown_role" }, 400);
      if (!isAllowedAppUrl(input.url)) return c.json({ error: "invalid_application_url" }, 400);
      // Members get a generated client ID; a chosen one could name a first-party client.
      if (input.oidcClientId === CLI_CLIENT_ID)
        return c.json({ error: "reserved_application" }, 409);
      if (!admin && input.oidcClientId) return c.json({ error: "oidc_client_id_admin_only" }, 403);
      if (input.type !== "OIDC" && input.oidcClientId)
        return c.json({ error: "oidc_client_required_or_unexpected" }, 400);
      // The NAS client is set up from the NAS settings (slug "nas"), never as a general app.
      if ((input.oidcClientId === config.NAS_OIDC_CLIENT_ID) !== (input.slug === "nas"))
        return c.json({ error: "reserved_for_nas" }, 409);
      if (input.protocolSettings && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      const id = randomUUID();
      const oidcClientId =
        input.type === "OIDC"
          ? (input.oidcClientId ?? `keyway-${input.slug}-${randomBytes(4).toString("hex")}`)
          : null;
      if (!admin && isReservedApp(config, { slug: input.slug, oidcClientId }))
        return c.json({ error: "reserved_application" }, 409);
      let createdApp;
      try {
        createdApp = await db.$transaction(
          async (tx) => {
            if (input.protocolSettings?.type === "SAML")
              await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('saml-username-nameid', 0))::text`;
            const created = await tx.application.create({
              data: {
                id,
                slug: input.slug,
                name: input.name,
                description: input.description,
                category: input.category,
                type: input.type,
                url: input.url,
                oidcClientId,
                // The NAS app signs in with NAS accounts; others opt in later (admins only).
                requiresNasAccount: input.slug === "nas",
                ownerId: auth.user.id,
                roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
                directoryRoles: {
                  create: (input.directoryRoles ?? input.roles).map((key) => ({
                    role: { connect: { key } },
                  })),
                },
              },
            });
            if (input.protocolSettings) {
              const prepared = await prepareSettings(config, created, input.protocolSettings, null);
              await tx.applicationSso.create({ data: { applicationId: created.id, ...prepared } });
            }
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "application.create",
                targetType: "application",
                targetId: created.id,
                outcome: "success",
              },
            });
            return created;
          },
          { timeout: 15000 },
        );
      } catch (error) {
        if (error instanceof SsoError) return c.json({ error: error.message }, 400);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "application_exists" }, 409);
        throw error;
      }
      return c.json(
        {
          id: createdApp.id,
          slug: createdApp.slug,
          name: createdApp.name,
          description: createdApp.description,
          category: createdApp.category,
          type: createdApp.type,
          url: createdApp.url,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps",
      request: {
        query: z.object({
          owner: z
            .enum(["me"])
            .optional()
            .describe("Only apps the signed-in person owns. Members always get only their own."),
        }),
      },
      responses: {
        200: json(z.array(adminAppSchema)),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const mine = c.req.valid("query").owner === "me";
      const apps = await db.application.findMany({
        where: mine ? myAppsWhere(auth) : manageableAppsWhere(auth),
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: appRelations,
      });
      return c.json(
        apps
          .filter((record) => hasAdminRole(auth) || !isReservedApp(config, record))
          .map((record) => adminView(record, config, auth)),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps/{id}/owner-candidates",
      description:
        "Who the app may be handed to (its owner or an administrator asks): active accounts that can use application management, matched by name or username, at most 20; and the roles that may own it, matched by name (administrators: the admin role, listed first, and every team role; others: the team roles they hold).",
      request: {
        params: z.object({ id: z.uuid() }),
        query: z.object({ query: z.string().trim().max(100).optional() }),
      },
      responses: {
        200: json(ownerCandidatesSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const target = await requireAppAccess(db, config, auth, id, {
        appRoute: { select: { zone: true } },
        ssoRoute: { select: { zone: true } },
      });
      if (!target) return c.json({ error: "not_found" }, 404);
      const infra = target.appRoute?.zone === "INFRA" || target.ssoRoute?.zone === "INFRA";
      const { query } = c.req.valid("query");
      const [people, roles] = await Promise.all([
        db.user.findMany({
          where: {
            ...ownerCandidatesWhere(query),
            ...(infra ? { roles: { some: { role: { key: LAB_OWNER_ROLE } } } } : {}),
          },
          select: { id: true, displayName: true, username: true },
          orderBy: [{ displayName: "asc" }, { id: "asc" }],
          take: 20,
        }),
        db.role.findMany({
          where: {
            ...ownerRoleCandidatesWhere(auth, query),
            ...(infra ? { key: LAB_OWNER_ROLE } : {}),
          },
          select: {
            id: true,
            key: true,
            label: true,
            team: true,
            _count: { select: { users: true } },
          },
          // The administrator role first, then the teams by name.
          orderBy: [{ team: "asc" }, { label: "asc" }, { id: "asc" }],
          take: 100,
        }),
      ]);
      return c.json(
        {
          people: people.map((person) => ({
            id: person.id,
            name: person.displayName,
            username: person.username,
          })),
          roles: roles.map((role) => ({
            id: role.id,
            key: role.key,
            name: roleName(role),
            members: role._count.users,
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-categories",
      description:
        "The shared category list for bookmarks, SSO apps and routes. Members get the categories they see in the directory plus those of their own apps.",
      responses: {
        200: json(appCategoriesSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      return c.json({ categories: await sharedCategories(db, config, auth) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/enable",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const record = await requireAppAccess(db, config, auth, c.req.valid("param").id, {
        appRoute: { select: { id: true } },
        sso: true,
      });
      if (!record) return c.json({ error: "not_found" }, 404);
      // Its route's on/off switch decides, together with the gateway.
      if (record.appRoute) return c.json({ error: "managed_by_app_route" }, 409);
      if (record.sso?.revokedAt) return c.json({ error: "sso_credentials_revoked" }, 400);
      if (
        record.sso &&
        (!config.OIDC_STORAGE_KEY ||
          (record.type === "OIDC"
            ? !config.OIDC_ISSUER
            : !config.SAML_ISSUER && !config.OIDC_ISSUER))
      )
        return c.json({ error: "protocol_not_configured" }, 400);
      if (record.type === "OIDC") {
        const clients: unknown = config.OIDC_CLIENTS_JSON
          ? JSON.parse(config.OIDC_CLIENTS_JSON)
          : null;
        const parsed = z.array(z.object({ client_id: z.string() })).safeParse(clients);
        if (
          !record.sso &&
          (!parsed.success ||
            !parsed.data.some((client) => client.client_id === record.oidcClientId))
        )
          return c.json({ error: "oidc_client_not_configured" }, 400);
      } else if (record.type === "SAML") {
        if (!record.sso) return c.json({ error: "saml_sp_not_configured" }, 400);
      } else if (record.type === "FORWARD_AUTH") {
        if (!config.APP_ROUTE_SUFFIX || !config.GATEWAY_AGENT_TOKEN)
          return c.json({ error: "gateway_not_configured" }, 400);
      } else if (record.type !== "BOOKMARK")
        return c.json({ error: "protocol_not_configured" }, 400);
      const enabled = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`application-sso:${record.id}`}, 0))::text`;
        await lockAppOwnerPair(tx, record.id);
        if (!(await requireAppAccess(tx, config, auth, record.id))) return null;
        const current = await tx.applicationSso.findUnique({ where: { applicationId: record.id } });
        if (current?.revokedAt) return false;
        await tx.application.update({ where: { id: record.id }, data: { enabled: true } });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.enable",
            targetType: "application",
            targetId: record.id,
            outcome: "success",
          },
        });
        return true;
      });
      if (enabled === null) return c.json({ error: "not_found" }, 404);
      if (!enabled) return c.json({ error: "sso_credentials_revoked" }, 400);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/apps/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(updateAppSchema) },
      responses: {
        200: json(adminAppSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const {
        roles,
        directoryRoles,
        maintenance,
        ownerId,
        owner: requestedOwner,
        ...fields
      } = c.req.valid("json");
      if (!(await requireAppAccess(db, config, auth, id)))
        return c.json({ error: "not_found" }, 404);
      if (!(await knownTeams([...(roles ?? []), ...(directoryRoles ?? [])])))
        return c.json({ error: "unknown_role" }, 400);
      if (requestedOwner !== undefined && ownerId !== undefined)
        return c.json({ error: "invalid_owner" }, 400);
      if ((ownerId !== undefined || requestedOwner === null) && !hasAdminRole(auth))
        return c.json({ error: "owner_change_admin_only" }, 403);
      const owner = ownerId === undefined ? requestedOwner : ownerId ? { personId: ownerId } : null;
      if (fields.requiresNasAccount !== undefined) {
        if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
        const target = await db.application.findUnique({
          where: { id },
          select: { type: true, slug: true },
        });
        // Only OIDC sign-in checks it; the NAS app always needs a NAS account.
        if (target?.type !== "OIDC" || target.slug === "nas")
          return c.json({ error: "nas_requirement_not_applicable" }, 409);
      }
      if (fields.url !== undefined && !isAllowedAppUrl(fields.url))
        return c.json({ error: "invalid_application_url" }, 400);
      if (maintenance?.alternativeUrl && !isAllowedAppUrl(maintenance.alternativeUrl))
        return c.json({ error: "invalid_application_url" }, 400);
      const data = Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ) as Prisma.ApplicationUncheckedUpdateInput;
      if (maintenance !== undefined) {
        data.maintenanceReason = maintenance?.reason ?? null;
        data.maintenanceAlternativeUrl = maintenance?.alternativeUrl ?? null;
      }
      if (owner !== undefined)
        Object.assign(data, owner ? ownerColumns(owner) : { ownerId: null, ownerRoleId: null });
      const managed = await db.appRoute.count({ where: { applicationId: id } });
      // A route's address and access rules belong to the route; the gateway serves them.
      if (managed && (fields.url !== undefined || roles !== undefined))
        return c.json({ error: "managed_by_app_route" }, 409);
      const updated = await db.$transaction(async (tx) => {
        await lockAppOwnerPair(tx, id);
        const existing = await requireAppAccess(tx, config, auth, id, {
          appRoute: { select: { zone: true } },
          ssoRoute: { select: { zone: true, application: { select: { id: true, name: true } } } },
        });
        if (!existing) return null;
        // Resolve the owner under the pair locks, against the current route zone.
        if (owner) {
          let next: NextOwner = null;
          if ("personId" in owner) {
            const person = await tx.user.findUnique({
              where: { id: owner.personId, kind: "PERSON" },
              select: { status: true, roles: { select: { role: { select: { key: true } } } } },
            });
            next = person && {
              kind: "person",
              status: person.status,
              roles: person.roles.map(({ role }) => role.key),
            };
          } else {
            // Team roles own apps, and the admin role (the lab's); other system roles do not.
            const nextRole = await tx.role.findUnique({
              where: { id: owner.roleId },
              select: { key: true, team: true },
            });
            next = nextRole && { kind: "role", key: nextRole.key, team: nextRole.team };
          }
          const infra = existing.appRoute?.zone === "INFRA" || existing.ssoRoute?.zone === "INFRA";
          const error = ownerChangeError(auth, next, infra);
          if (error) return error;
        }
        const record = await tx.application.update({
          where: { id },
          data: {
            ...data,
            ...(roles
              ? {
                  roles: {
                    deleteMany: {},
                    create: roles.map((key) => ({ role: { connect: { key } } })),
                  },
                }
              : {}),
            ...(directoryRoles
              ? {
                  directoryRoles: {
                    deleteMany: {},
                    create: directoryRoles.map((key) => ({ role: { connect: { key } } })),
                  },
                }
              : {}),
          },
          include: appRelations,
        });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.update",
            targetType: "application",
            targetId: id,
            outcome: "success",
            detail: {
              fields: [
                ...Object.keys(data),
                ...(roles ? ["roles"] : []),
                ...(directoryRoles ? ["directoryRoles"] : []),
              ],
              ...(ownerId !== undefined ? { ownerId } : {}),
              ...(owner !== undefined ? { owner: owner ? ownerDetail(owner) : null } : {}),
            },
          },
        });
        const columns = owner ? ownerColumns(owner) : null;
        const recipients =
          columns?.ownerId && columns.ownerId !== existing.ownerId
            ? [columns.ownerId]
            : columns?.ownerRoleId && columns.ownerRoleId !== existing.ownerRoleId
              ? await roleHolders(tx, columns.ownerRoleId)
              : [];
        // A route's sign-in app changes owner with its route (the database copies it): one
        // notice, about the entry people know, the route.
        const entry = existing.ssoRoute?.application ?? record;
        if (recipients.length)
          await notify(tx, appOwnerTransferred, {
            recipients,
            subject: { type: "application", id: entry.id },
            actorId: auth.user.id,
            data: { name: entry.name },
            dedupeKey: `membership.app_owner_transferred:${entry.id}:${record.updatedAt.getTime()}`,
          });
        return record;
      });
      if (updated === "infra_owner_admin_only") return c.json({ error: updated }, 409);
      if (typeof updated === "string") return c.json({ error: updated }, 400);
      return updated
        ? c.json(adminView(updated, config, auth), 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/apps/{id}/position",
      description:
        "Places the app in its 應用目錄 section (its category, 成員的應用 or 未分類) and renumbers that section 10, 20, 30… in one transaction, so the order holds whatever the names. Whoever manages the app may place it; the other apps only change order.",
      request: { params: z.object({ id: z.uuid() }), body: json(appPositionSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const { after } = c.req.valid("json");
      if (!(await requireAppAccess(db, config, auth, id)))
        return c.json({ error: "not_found" }, 404);
      const result = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('directory-position',0))::text`;
        if (!(await requireAppAccess(tx, config, auth, id))) return "not_found" as const;
        const peers = await sectionPeers(tx, id);
        if (!peers?.some((peer) => peer.id === id)) return "not_found" as const;
        const positions = new Map(peers.map((peer) => [peer.id, peer.sortOrder]));
        const rest = peers.filter((peer) => peer.id !== id);
        const at = after === null ? 0 : rest.findIndex((peer) => peer.id === after) + 1;
        if (after !== null && at === 0) return "unknown_position" as const;
        const ordered = [...rest.slice(0, at), { id }, ...rest.slice(at)];
        for (const [index, peer] of ordered.entries()) {
          const sortOrder = (index + 1) * 10;
          const current = positions.get(peer.id);
          if (current !== sortOrder)
            await tx.application.update({ where: { id: peer.id }, data: { sortOrder } });
        }
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.update",
            targetType: "application",
            targetId: id,
            outcome: "success",
            detail: { fields: ["sortOrder"], after },
          },
        });
        return "ok" as const;
      });
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "unknown_position") return c.json({ error: "unknown_position" }, 400);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/disable",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      if (!(await requireAppAccess(db, config, auth, id)))
        return c.json({ error: "not_found" }, 404);
      if (await db.appRoute.count({ where: { applicationId: id } }))
        return c.json({ error: "managed_by_app_route" }, 409);
      const done = await db.$transaction(async (tx) => {
        await lockAppOwnerPair(tx, id);
        if (!(await requireAppAccess(tx, config, auth, id))) return false;
        const result = await tx.application.updateMany({ where: { id }, data: { enabled: false } });
        if (result.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.disable",
            targetType: "application",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return done ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}
