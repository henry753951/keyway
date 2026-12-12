import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { X509Certificate } from "node:crypto";
import type { Application, ApplicationSso } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import { canUseLabServices, requireAppAccess } from "../admin/app-access.ts";
import {
  ssoSecretSchema,
  ssoSettingsSchema,
  ssoVersionSchema,
  ssoViewSchema,
  ssoWriteSchema,
} from "./contracts.ts";
import {
  credentialKey,
  deploymentClient,
  identityProvider,
  legacySettings,
  prepareSettings,
  privateMaterial,
  samlIssuer,
  SsoError,
} from "./settings.ts";
import { overLimit } from "../../lib/rate-limit.ts";

const ssoRequests = LIMITS.ssoRequest;

type Record = Application & { sso: ApplicationSso | null };
function view(config: Config, app: Record) {
  const settings = app.sso
    ? ssoSettingsSchema.parse(app.sso.settings)
    : legacySettings(config, app);
  const certificatePem = app.sso?.signingCertPem ?? null;
  const certificate = certificatePem ? new X509Certificate(certificatePem) : null;
  const issuer =
    app.type === "OIDC" ? (config.OIDC_ISSUER ?? config.PUBLIC_ORIGIN) : samlIssuer(config);
  const entityId = settings?.type === "SAML" ? (app.sso?.entityId ?? `${issuer}/metadata`) : null;
  let metadataXml: string | null = null;
  if (settings?.type === "SAML" && certificatePem)
    metadataXml = identityProvider(
      config,
      app.slug,
      settings,
      "",
      certificatePem,
      entityId,
    ).getMetadata();
  return {
    version: app.sso?.version ?? 0,
    source: app.sso
      ? ("database" as const)
      : settings
        ? ("deployment" as const)
        : ("unconfigured" as const),
    available: Boolean(
      Buffer.from(config.OIDC_STORAGE_KEY ?? "", "base64").length === 32 &&
      (app.type === "OIDC" ? config.OIDC_ISSUER : config.SAML_ISSUER || config.OIDC_ISSUER),
    ),
    revoked: Boolean(app.sso?.revokedAt),
    settings,
    issuer,
    discoveryUrl: app.type === "OIDC" ? `${issuer}/.well-known/openid-configuration` : null,
    jwksUrl: app.type === "OIDC" ? `${issuer}/jwks` : null,
    clientId: app.oidcClientId,
    metadataUrl: app.type === "SAML" ? `${issuer}/metadata/${app.slug}` : null,
    entityId,
    ssoUrl: app.type === "SAML" ? `${issuer}/sso/${app.slug}` : null,
    certificatePem,
    certificateFingerprint: certificate?.fingerprint256 ?? null,
    certificateExpiresAt: certificate ? new Date(certificate.validTo).toISOString() : null,
    metadataXml,
    hasSecret: app.sso
      ? Boolean(app.sso.secretCiphertext) && !app.sso.revokedAt
      : app.type === "OIDC" && Boolean(deploymentClient(config, app.oidcClientId)?.client_secret),
  };
}
export function registerSsoRoutes({ app, db, config, authenticateRequest }: RouteContext): void {
  const path = "/api/v1/admin/apps/{id}/sso";
  const params = z.object({ id: z.uuid() });
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
    429: json(errorSchema),
    503: json(errorSchema),
  };
  app.openapi(
    createRoute({
      method: "get",
      path,
      request: { params },
      responses: { 200: json(ssoViewSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const record = await requireAppAccess(db, config, auth, c.req.valid("param").id, {
        sso: true,
      });
      if (!record) return c.json({ error: "not_found" }, 404);
      if (!["OIDC", "SAML"].includes(record.type))
        return c.json({ error: "protocol_type_mismatch" }, 400);
      return c.json(view(config, record), 200);
    },
  );

  for (const operation of ["save", "secret", "rotate", "revoke"] as const) {
    const response = operation === "secret" ? ssoSecretSchema : ssoViewSchema;
    const body = operation === "save" ? ssoWriteSchema : ssoVersionSchema;
    app.openapi(
      createRoute({
        method: operation === "save" ? "put" : "post",
        path: operation === "save" ? path : `${path}/${operation}`,
        request: { params, body: json(body) },
        responses: { 200: json(response), ...errors },
      }),
      async (c) => {
        const auth = await authenticateRequest(c);
        if (!auth) return c.json({ error: "unauthorized" }, 401);
        if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
        const id = c.req.valid("param").id;
        // Before the budget, so probing other people's app IDs neither spends it nor tells.
        if (!(await requireAppAccess(db, config, auth, id)))
          return c.json({ error: "not_found" }, 404);
        if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
        const input = c.req.valid("json");
        // Actor-wide budget across API replicas; each request within it is audited.
        const allowed = await db.$transaction(async (tx) => {
          if (await overLimit(tx, ssoRequests, auth.user.id)) return false;
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "application.sso.request",
              targetType: "application",
              targetId: id,
              outcome: "requested",
              detail: { operation },
            },
          });
          return true;
        });
        if (!allowed) return c.json({ error: "rate_limited" }, 429);
        const record = await requireAppAccess(db, config, auth, id, { sso: true });
        if (!record) return c.json({ error: "not_found" }, 404);
        if (!["OIDC", "SAML"].includes(record.type))
          return c.json({ error: "protocol_type_mismatch" }, 400);
        if ((record.sso?.version ?? 0) !== input.version)
          return c.json({ error: "sso_version_conflict" }, 409);
        if (operation === "secret") {
          // SAML signing private keys never leave the backend. DSM needs the public certificate.
          if (record.type !== "OIDC" || record.sso?.revokedAt)
            return c.json({ error: "secret_unavailable" }, 409);
          const secret = record.sso
            ? privateMaterial(config, record.sso)
            : deploymentClient(config, record.oidcClientId)?.client_secret;
          if (!secret) return c.json({ error: "secret_unavailable" }, 409);
          await db.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "application.sso.secret.view",
              targetType: "application",
              targetId: id,
              outcome: "success",
            },
          });
          return c.json({ secret }, 200);
        }
        const settings =
          operation === "save"
            ? ssoWriteSchema.parse(input).settings
            : record.sso
              ? ssoSettingsSchema.parse(record.sso.settings)
              : legacySettings(config, record);
        if (!settings) return c.json({ error: "sso_not_configured" }, 400);
        try {
          credentialKey(config, id);
          const prepared =
            operation === "revoke"
              ? {
                  settings,
                  secretCiphertext: null,
                  signingCertPem: record.sso?.signingCertPem ?? null,
                  entityId: record.sso?.entityId ?? null,
                  revokedAt: new Date(),
                }
              : await prepareSettings(config, record, settings, record.sso, operation === "rotate");
          const updated = await db.$transaction(async (tx) => {
            // Keep NameID configuration changes ordered with username changes across replicas.
            if (record.type === "SAML")
              await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('saml-username-nameid', 0))::text`;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`application-sso:${id}`}, 0))::text`;
            const current = await tx.applicationSso.findUnique({ where: { applicationId: id } });
            if ((current?.version ?? 0) !== input.version) return null;
            await tx.applicationSso.upsert({
              where: { applicationId: id },
              create: { applicationId: id, ...prepared },
              update: { ...prepared, version: { increment: 1 } },
            });
            if (record.type === "SAML")
              await tx.samlRequest.deleteMany({ where: { spSlug: record.slug, consumedAt: null } });
            if (operation === "revoke")
              await tx.application.update({ where: { id }, data: { enabled: false } });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: `application.sso.${operation}`,
                targetType: "application",
                targetId: id,
                outcome: "success",
                detail: { version: input.version + 1 },
              },
            });
            return tx.application.findUniqueOrThrow({ where: { id }, include: { sso: true } });
          });
          return updated
            ? c.json(view(config, updated), 200)
            : c.json({ error: "sso_version_conflict" }, 409);
        } catch (error) {
          if (error instanceof SsoError) return c.json({ error: error.message }, 400);
          throw error;
        }
      },
    );
  }
}
