import { z } from "@hono/zod-openapi";
import { passkeyResponseSchema } from "../auth/passkey.ts";
import { isDsmOrigin } from "./tls.ts";

export const nasAccountSchema = z
  .object({
    userId: z.uuid(),
    linked: z.boolean(),
    nasUid: z.number().int().nullable(),
    username: z.string(),
    tier: z.enum(["MEMBER", "ADMIN"]),
    status: z.enum(["APPLYING", "ACTIVE", "DISABLED", "ERROR"]),
    version: z.number().int(),
    passwordSetAt: z.iso.datetime().nullable(),
    errorCode: z.string().nullable(),
  })
  .openapi("NasAccount");
export const nasLinksSchema = {
  dsmUrl: z.url().nullable(),
  /** The personal SMB share, e.g. \\10.20.0.46\home; null until the NAS API is set up. */
  smbPath: z.string().nullable(),
};
export const nasOverviewSchema = z
  .object({
    configured: z.boolean(),
    automaticSync: z.boolean(),
    ...nasLinksSchema,
    /** The OIDC client DSM uses; the NAS app is created with it from the NAS settings. */
    clientId: z.string(),
    /** The NAS app in the directory, created from the NAS settings; null until then. */
    app: z
      .object({
        id: z.uuid(),
        enabled: z.boolean(),
        clientId: z.string(),
        /** Keyway roles allowed to sign in to DSM (a NAS account is also required). */
        roles: z.array(z.object({ key: z.string(), label: z.string() })),
      })
      .nullable(),
    /**
     * While `app` is null: when it was last deleted from the app directory (within the audit
     * log's retention), so the page offers to recreate it rather than a first setup.
     */
    appDeletedAt: z.iso.datetime().nullable(),
    /**
     * Server settings NAS sign-in still needs (NAS_DSM_URL, OIDC_ISSUER, OIDC_STORAGE_KEY), so
     * the page says what to set before anyone tries; empty when the app can be created.
     */
    ssoMissing: z.array(z.string()),
    /** The DSM groups each NAS tier is placed in; Keyway changes no other group. */
    groups: z.array(
      z.object({
        tier: z.enum(["MEMBER", "ADMIN"]),
        groups: z.array(z.string()),
        accounts: z.number().int(),
      }),
    ),
    /** The DSM account Keyway signs in with to manage accounts; null until configured. */
    connector: z.string().nullable(),
    items: z.array(
      nasAccountSchema.extend({
        displayName: z.string(),
        keywayUsername: z.string(),
        userStatus: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
      }),
    ),
  })
  .openapi("NasOverview");
export const nasPasswordValue = z
  .string()
  .min(16)
  .max(127)
  .refine(
    (value) =>
      Buffer.byteLength(value) <= 127 &&
      Array.from(value).every(
        (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
      ),
    "Use 16–127 characters without control characters",
  );
export const nasPasswordSchema = z
  .object({ version: z.number().int().min(1), password: nasPasswordValue })
  .strict()
  .openapi("NasPassword");
export const nasStrengthInput = nasPasswordSchema.omit({ version: true });
export const nasStrengthSchema = z
  .object({ score: z.number().int(), entropy: z.number(), acceptable: z.boolean() })
  .openapi("NasPasswordStrength");

/** Unpadded base64url bytes of an exact or bounded length. */
const bytes = (min: number, max = min) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .refine(
      (value) => {
        const length = Buffer.from(value, "base64url").length;
        return length >= min && length <= max;
      },
      `Use ${min === max ? min : `${min}–${max}`} base64url bytes`,
    );
/**
 * One wrapped copy of the vault's data key: AES-256-GCM under a key the browser derives from
 * the Passkey's PRF output for prfSalt. The server never sees the PRF output or the data key.
 */
const wrapFields = { prfSalt: bytes(32), wrappedKey: bytes(48), wrapIv: bytes(12) };
export const nasVaultSealedSchema = z
  .object({
    /** The password under the data key (AES-256-GCM, AAD bound to the user). */
    ciphertext: bytes(17, 143),
    iv: bytes(12),
    ...wrapFields,
  })
  .openapi("NasPasswordSealed");
/**
 * PUT /me/nas/password. `vault` (optional) is the encrypted copy with the Passkey assertion whose
 * PRF output sealed it. That one assertion is also the re-check (signing UX, 2026-12-03): a
 * session older than 5 minutes needs no separate 確認是你本人 before it.
 */
export const nasPasswordChangeSchema = z
  .object({
    version: z.number().int().min(1),
    password: nasPasswordValue,
    vault: passkeyResponseSchema.extend({ sealed: nasVaultSealedSchema }).optional(),
  })
  .strict()
  .openapi("NasPasswordChange");
export const nasVaultOptionsSchema = z
  .object({
    challengeId: z.uuid(),
    options: z.object({ challenge: z.string() }),
    /** PRF inputs of the Passkeys that hold a wrapped key, by WebAuthn credential ID. */
    salts: z.array(z.object({ credentialId: z.string(), prfSalt: z.string() })),
  })
  .openapi("NasVaultOptions");

/** An https origin, exactly: `https://nas.local:5001`. */
const dsmOriginSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (value) => isDsmOrigin(value),
    "Use the DSM address as https://host or https://host:port, with no path",
  );
const sha256Pattern = /^(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$|^[0-9A-Fa-f]{64}$/;
const noControls = (value: string) =>
  Array.from(value).every((character) => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  });

/**
 * How Keyway trusts the DSM certificate: the fingerprint the admin confirmed (`pinned`, works
 * for self-signed certificates), or the CA certificate that issued it (`ca`, advanced).
 */
export const nasTrustInputSchema = z
  .discriminatedUnion("mode", [
    z
      .object({
        mode: z.literal("pinned"),
        /** The SHA-256 fingerprint from the probe, with or without colons. */
        sha256: z.string().regex(sha256Pattern, "Use a SHA-256 fingerprint"),
      })
      .strict(),
    z
      .object({
        mode: z.literal("ca"),
        /** The CA certificate, PEM. */
        caPem: z.string().min(100).max(20_000),
        /** The name on the DSM certificate; `synology` for DSM's default certificate. */
        serverName: z.string().min(1).max(253).default("synology"),
      })
      .strict(),
  ])
  .openapi("NasTrustInput");

export const nasConnectionSaveSchema = z
  .object({
    origin: dsmOriginSchema,
    /** A dedicated DSM administrator for Keyway, not a personal account. */
    username: z.string().trim().min(1).max(64).refine(noControls, "No control characters"),
    password: z.string().min(16).max(127).refine(noControls, "No control characters"),
    trust: nasTrustInputSchema,
  })
  .strict()
  .openapi("NasConnectionSave");
export const nasProbeInputSchema = z
  .object({ origin: dsmOriginSchema })
  .strict()
  .openapi("NasProbeInput");
export const nasCertificateSchema = z
  .object({
    origin: z.string(),
    sha256: z.string(),
    subject: z.string(),
    issuer: z.string(),
    validFrom: z.iso.datetime().nullable(),
    validTo: z.iso.datetime().nullable(),
    /** Informational: whether the certificate signed itself. Pinning does not depend on it. */
    selfSigned: z.boolean(),
  })
  .openapi("NasCertificate");
export const nasSyncInputSchema = z
  .object({ enabled: z.boolean() })
  .strict()
  .openapi("NasSyncInput");
export const nasConnectionSchema = z
  .object({
    /** env: NAS_API_* settings (read-only here); database: saved here; none: not connected. */
    source: z.enum(["env", "database", "none"]),
    /** Whether NAS sign-in and sync can talk to DSM now. */
    configured: z.boolean(),
    /** False while env settings are in use: change them on the server, not here. */
    editable: z.boolean(),
    origin: z.string().nullable(),
    username: z.string().nullable(),
    /** Whether a password is set; the password itself is never returned. */
    passwordSaved: z.boolean(),
    trust: z
      .object({
        mode: z.enum(["pinned", "ca"]),
        sha256: z.string().nullable(),
        subject: z.string().nullable(),
        issuer: z.string().nullable(),
        validFrom: z.iso.datetime().nullable(),
        validTo: z.iso.datetime().nullable(),
        serverName: z.string().nullable(),
      })
      .nullable(),
    automaticSync: z.boolean(),
    connectedAt: z.iso.datetime().nullable(),
    /** Set when the saved connection cannot be used until the server setup is fixed. */
    problem: z.enum(["oidc_storage_key_missing", "nas_secret_unreadable"]).nullable(),
    /** Where members open DSM: NAS_DSM_URL, else the DSM address. */
    dsmUrl: z.url().nullable(),
    /** Values for DSM's generic OIDC profile (Settings: Keyway as the identity provider). */
    sso: z.object({
      issuer: z.url().nullable(),
      discoveryUrl: z.url().nullable(),
      clientId: z.string(),
      redirectUri: z.url().nullable(),
      scopes: z.string(),
      usernameClaim: z.string(),
    }),
    groups: z.object({ member: z.string(), admin: z.string() }),
    /** Help text for the connector account (zh-Hant), also used in errors. */
    accountAdvice: z.string(),
  })
  .openapi("NasConnection");
/**
 * Every stable error code the connection routes return. Codes from DSM sign-in are named by what
 * the admin can do: wrong credentials, a disabled or expired account, two-step verification, a
 * blocked address. Upstream text is never a code.
 */
export const nasConnectionErrorCodes = [
  "unauthorized",
  "forbidden",
  "recent_login_required",
  "rate_limited",
  "nas_origin_invalid",
  "nas_address_refused",
  "nas_unavailable",
  "nas_timeout",
  "nas_invalid_response",
  "nas_response_limit",
  "nas_certificate_changed",
  "nas_certificate_untrusted",
  "nas_ca_invalid",
  "nas_login_failed",
  "nas_account_disabled_on_nas",
  "nas_permission_denied",
  "nas_two_factor_required",
  "nas_ip_blocked",
  "nas_password_expired",
  "nas_not_administrator",
  "nas_group_missing",
  "nas_managed_by_environment",
  "nas_not_connected",
  "oidc_storage_key_missing",
  "nas_secret_unreadable",
] as const;
export type NasConnectionErrorCode = (typeof nasConnectionErrorCodes)[number];

/** Error bodies of the connection routes: a stable code, and help text when an admin can act. */
export const nasConnectionErrorSchema = z
  .object({ error: z.enum(nasConnectionErrorCodes), help: z.string().optional() })
  .openapi("NasConnectionError");
