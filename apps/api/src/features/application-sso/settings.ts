import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { generateKeyPair, hkdfSync, randomBytes, X509Certificate } from "node:crypto";
import { promisify } from "node:util";
import type { ClientMetadata } from "oidc-provider";
import * as saml from "samlify";
import type { Application, ApplicationSso } from "../../generated/prisma/client.ts";
import { minimalChildEnv } from "../../lib/child-env.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { decryptSecret, encryptSecret } from "../../lib/mfa.ts";
import { protocolUrl, ssoSettingsSchema, type SsoSettings } from "./contracts.ts";

export class SsoError extends Error {}
/** Pin the observed client version through one request, including concurrent rotations. */
export const oidcClientVersions = new AsyncLocalStorage<Map<string, number>>();
export const samlIssuer = (config: Config) =>
  config.SAML_ISSUER ?? config.OIDC_ISSUER ?? config.PUBLIC_ORIGIN;
export function credentialKey(config: Config, appId: string): Buffer {
  const root = Buffer.from(config.OIDC_STORAGE_KEY ?? "", "base64");
  if (root.length !== 32) throw new SsoError("sso_storage_not_configured");
  return Buffer.from(
    hkdfSync("sha256", root, Buffer.alloc(0), `keyway.application-sso:${appId}`, 32),
  );
}
export function privateMaterial(config: Config, row: ApplicationSso): string | null {
  return row.secretCiphertext
    ? decryptSecret(credentialKey(config, row.applicationId), row.secretCiphertext)
    : null;
}
export function deploymentClient(
  config: Config,
  clientId: string | null,
): ClientMetadata | undefined {
  const clients = JSON.parse(config.OIDC_CLIENTS_JSON ?? "[]") as ClientMetadata[];
  return clients.find((item) => item.client_id === clientId);
}
export function legacySettings(config: Config, app: Application): SsoSettings | null {
  if (app.type === "OIDC") {
    const client = deploymentClient(config, app.oidcClientId);
    if (!client) return null;
    return {
      type: "OIDC",
      redirectUris: [...(client.redirect_uris ?? [])],
      postLogoutRedirectUris: [...(client.post_logout_redirect_uris ?? [])],
      authMethod: client.token_endpoint_auth_method as
        | "none"
        | "client_secret_basic"
        | "client_secret_post",
      signingAlgorithm: client.id_token_signed_response_alg as "ES256" | "RS256",
      pkceRequired: client.require_pkce !== false,
      scopes: [
        "openid",
        "profile",
        "email",
        "roles",
        ...(client.grant_types?.includes("refresh_token") ? ["offline_access" as const] : []),
      ],
    };
  }
  return null;
}

/** Imported XML stays local: no metadata URLs, entity expansion or network discovery. */
export function serviceProvider(settings: Extract<SsoSettings, { type: "SAML" }>) {
  try {
    const xml = settings.spMetadata;
    if (
      /<!DOCTYPE|<!ENTITY/i.test(xml) ||
      (xml.match(/<(?:[\w.-]+:)?EntityDescriptor\b/g) ?? []).length !== 1 ||
      (xml.match(/<(?:[\w.-]+:)?SPSSODescriptor\b/g) ?? []).length !== 1
    )
      throw new SsoError("invalid_sp_metadata");
    const sp = saml.ServiceProvider({
      metadata: xml,
      wantAssertionsSigned: true,
      wantMessageSigned: true,
    });
    const entity = sp.entityMeta.getEntityID();
    const acs = sp.entityMeta.getAssertionConsumerService("post");
    if (
      !entity ||
      entity.length > 2048 ||
      Array.from(entity).some((character) => character.charCodeAt(0) < 32) ||
      typeof acs !== "string" ||
      !protocolUrl(acs) ||
      !sp.entityMeta.isAuthnRequestSigned()
    )
      throw new SsoError("signed_sp_with_one_https_acs_required");
    const signing = sp.entityMeta.getX509Certificate("signing");
    const certificates = Array.isArray(signing) ? signing : [signing];
    if (!signing || !certificates.length) throw new SsoError("sp_signing_certificate_required");
    for (const body of certificates) {
      const cert = new X509Certificate(
        body.includes("-----BEGIN")
          ? body
          : `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`,
      );
      if (
        cert.publicKey.asymmetricKeyType !== "rsa" ||
        (cert.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw new SsoError("sp_rsa_certificate_required");
    }
    if (settings.encrypted && !sp.entityMeta.getX509Certificate("encryption"))
      throw new SsoError("sp_encryption_certificate_required");
    return sp;
  } catch (error) {
    if (error instanceof SsoError) throw error;
    throw new SsoError("invalid_sp_metadata");
  }
}

export function identityProvider(
  config: Config,
  slug: string,
  settings: Extract<SsoSettings, { type: "SAML" }>,
  key: string,
  cert: string,
  entityId?: string | null,
) {
  const issuer = samlIssuer(config);
  return saml.IdentityProvider({
    entityID: entityId ?? `${issuer}/metadata/${slug}`,
    privateKey: key,
    signingCert: cert,
    wantAuthnRequestsSigned: true,
    isAssertionEncrypted: settings.encrypted,
    nameIDFormat: [
      settings.nameId === "email"
        ? "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
        : settings.nameId === "username"
          ? "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified"
          : "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent",
    ],
    singleSignOnService: [
      {
        Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
        Location: `${issuer}/sso/${slug}`,
      },
    ],
    requestSignatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
  });
}

async function signingPair(slug: string): Promise<{ key: string; cert: string }> {
  const { privateKey } = await promisify(generateKeyPair)("rsa", {
    modulusLength: 3072,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const cert = await new Promise<string>((resolve, reject) => {
    // Node pipes are sockets on Linux; OpenSSL cannot reopen those via /dev/stdin.
    // cat supplies a real OS pipe. Private bytes remain on stdin, never in argv/files.
    const child = spawn(
      "sh",
      [
        "-c",
        'cat | exec openssl req -new -x509 -key /dev/stdin -sha256 -days 365 -subj "$1"',
        "saml-signing",
        `/CN=Keyway SAML ${slug}`,
      ],
      { env: minimalChildEnv(), stdio: ["pipe", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(() => child.kill(), 5000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16384) child.kill();
      else chunks.push(chunk);
    });
    child.stdin.on("error", () => {});
    child.once("error", () => {
      clearTimeout(timer);
      reject(new SsoError("certificate_generation_unavailable"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
      else reject(new SsoError("certificate_generation_unavailable"));
    });
    child.stdin.end(privateKey);
  });
  new X509Certificate(cert);
  return { key: privateKey, cert };
}

export async function prepareSettings(
  config: Config,
  app: Application,
  settings: SsoSettings,
  current: ApplicationSso | null,
  rotate = false,
) {
  if (settings.type !== app.type) throw new SsoError("protocol_type_mismatch");
  const key = credentialKey(config, app.id);
  let secret = current ? privateMaterial(config, current) : null;
  let certificate = current?.signingCertPem ?? null;
  let entityId = current?.entityId ?? null;
  if (settings.type === "OIDC") {
    if (!config.OIDC_ISSUER || !app.oidcClientId) throw new SsoError("oidc_not_configured");
    const jwks = JSON.parse(config.OIDC_JWKS_JSON ?? "{}") as { keys?: { kty: string }[] };
    if (
      !jwks.keys?.some(
        (item) => item.kty === (settings.signingAlgorithm === "RS256" ? "RSA" : "EC"),
      )
    )
      throw new SsoError("signing_algorithm_unavailable");
    if (!current) secret = deploymentClient(config, app.oidcClientId)?.client_secret ?? null;
    secret =
      settings.authMethod === "none"
        ? null
        : rotate || !secret
          ? randomBytes(32).toString("base64url")
          : secret;
  } else {
    if (!config.SAML_ISSUER && !config.OIDC_ISSUER) throw new SsoError("saml_not_configured");
    serviceProvider(settings);
    if (rotate || !secret || !certificate) {
      const pair = await signingPair(app.slug);
      secret = pair.key;
      certificate = pair.cert;
    }
    entityId ??= `${samlIssuer(config)}/metadata/${app.slug}`;
  }
  return {
    settings,
    secretCiphertext: secret ? encryptSecret(key, secret) : null,
    signingCertPem: certificate,
    entityId,
    revokedAt: null,
  };
}

/** oidc-provider re-reads adapter clients each request, so edits/rotation work across replicas. */
export async function loadOidcClient(
  db: Db,
  config: Config,
  clientId: string,
): Promise<ClientMetadata | undefined> {
  const app = await db.application.findUnique({
    where: { oidcClientId: clientId },
    include: { sso: true },
  });
  if (!app || app.type !== "OIDC" || !app.enabled || app.sso?.revokedAt) return undefined;
  const versions = oidcClientVersions.getStore();
  const version = app.sso?.version ?? 0;
  if (versions?.has(clientId) && versions.get(clientId) !== version) return undefined;
  versions?.set(clientId, version);
  const legacy = deploymentClient(config, clientId);
  if (!app.sso) return legacy;
  const settings = ssoSettingsSchema.parse(app.sso.settings);
  if (settings.type !== "OIDC") return undefined;
  const secret = privateMaterial(config, app.sso);
  return {
    ...legacy,
    client_id: clientId,
    redirect_uris: settings.redirectUris,
    post_logout_redirect_uris: settings.postLogoutRedirectUris,
    token_endpoint_auth_method: settings.authMethod,
    id_token_signed_response_alg: settings.signingAlgorithm,
    grant_types: [
      "authorization_code",
      ...(settings.scopes.includes("offline_access") ? ["refresh_token"] : []),
    ],
    response_types: ["code"],
    scope: settings.scopes.join(" "),
    require_pkce: settings.pkceRequired,
    ...(secret ? { client_secret: secret } : { client_secret: undefined }),
  };
}
