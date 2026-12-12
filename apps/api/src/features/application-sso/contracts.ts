import { z } from "@hono/zod-openapi";

/** Exact callback URLs, never patterns or credentials. HTTP is limited to loopback. */
export function protocolUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      !/[\\\s]/.test(value) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !value.includes("*") &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
const urls = z
  .array(z.url().max(2048).refine(protocolUrl))
  .max(10)
  .refine((values) => new Set(values).size === values.length, "Duplicate URL");
export const oidcSettingsSchema = z
  .object({
    type: z.literal("OIDC"),
    redirectUris: urls.min(1),
    postLogoutRedirectUris: urls.default([]),
    authMethod: z.enum(["client_secret_basic", "client_secret_post", "none"]),
    pkceRequired: z.boolean().default(true),
    signingAlgorithm: z.enum(["ES256", "RS256"]),
    scopes: z
      .array(z.enum(["openid", "profile", "email", "roles", "offline_access"]))
      .min(1)
      .max(5)
      .refine((values) => values.includes("openid") && new Set(values).size === values.length),
  })
  .strict()
  .refine(
    (value) => value.authMethod !== "none" || !value.scopes.includes("offline_access"),
    "Public clients cannot receive refresh tokens",
  )
  .refine(
    (value) =>
      value.pkceRequired ||
      (value.authMethod !== "none" &&
        value.redirectUris.every((uri) => new URL(uri).protocol === "https:")),
    "Disabling PKCE requires a confidential client with exact HTTPS callbacks",
  )
  .openapi("OidcApplicationSettings");
export const samlSettingsSchema = z
  .object({
    type: z.literal("SAML"),
    spMetadata: z.string().min(100).max(12000),
    nameId: z.enum(["subject", "username", "email"]).default("subject"),
    encrypted: z.boolean().default(false),
  })
  .strict()
  .openapi("SamlApplicationSettings");
export const ssoSettingsSchema = z
  .discriminatedUnion("type", [oidcSettingsSchema, samlSettingsSchema])
  .openapi("ApplicationSsoSettings");
export const ssoWriteSchema = z
  .object({
    version: z.number().int().min(0),
    settings: ssoSettingsSchema,
  })
  .strict()
  .openapi("ApplicationSsoWrite");
export const ssoVersionSchema = z.object({ version: z.number().int().min(0) }).strict();
export const ssoViewSchema = z
  .object({
    version: z.number().int(),
    source: z.enum(["database", "deployment", "unconfigured"]),
    available: z.boolean(),
    revoked: z.boolean(),
    settings: z.union([ssoSettingsSchema, z.null()]),
    issuer: z.string(),
    discoveryUrl: z.string().nullable(),
    jwksUrl: z.string().nullable(),
    clientId: z.string().nullable(),
    metadataUrl: z.string().nullable(),
    entityId: z.string().nullable(),
    ssoUrl: z.string().nullable(),
    certificatePem: z.string().nullable(),
    certificateFingerprint: z.string().nullable(),
    certificateExpiresAt: z.string().nullable(),
    metadataXml: z.string().nullable(),
    hasSecret: z.boolean(),
  })
  .openapi("ApplicationSso");
export const ssoSecretSchema = z.object({ secret: z.string() }).openapi("ApplicationSsoSecret");
export type SsoSettings = z.infer<typeof ssoSettingsSchema>;
