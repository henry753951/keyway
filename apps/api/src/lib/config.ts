import { probeTargets } from "../features/service-status/targets.ts";
import { accountMappings } from "../idp/account-mapping.ts";
import { BlockList } from "node:net";
import { z } from "zod";
import { underSuffix } from "../features/app-routes/gateway-config.ts";
import { customHostProblem } from "../features/app-routes/suffixes.ts";

const nonPublicWan = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  nonPublicWan.addSubnet(address, prefix, "ipv4");

// Shared building blocks

const flag = (fallback: "true" | "false") =>
  z
    .enum(["true", "false"])
    .default(fallback)
    .transform((value) => value === "true");

const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback);

const hostSuffix = z
  .string()
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
  .optional();

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/**
 * Fails every unset key of `keys` when at least one of them is set, saying how to finish the
 * group or turn `feature` off; `howTo` says where the missing values come from.
 */
function setTogether<K extends string>(feature: string, keys: readonly K[], howTo = "") {
  return (value: Partial<Record<K, unknown>>, ctx: z.RefinementCtx) => {
    const missing = keys.filter((key) => value[key] === undefined);
    if (missing.length === 0 || missing.length === keys.length) return;
    const set = keys.filter((key) => !missing.includes(key));
    for (const key of missing)
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `${feature[0]!.toUpperCase()}${feature.slice(1)} needs ${missing.join(", ")} as well. Set ${missing.length > 1 ? "them" : "it"}, or remove ${set.join(", ")} to leave ${feature} off.${howTo && ` ${howTo}`}`,
      });
  };
}

// Groups, one per feature

const databaseUrl = z.string().url();

const serverSchema = z.object({
  DATABASE_URL: databaseUrl,
  ALERTMANAGER_WEBHOOK_TOKEN: z
    .string()
    .regex(/^[!-~]{32,256}$/)
    .optional(),
  KEYWAY_MONITORING_JSON: z
    .string()
    .transform((value, ctx): unknown => {
      try {
        return JSON.parse(value);
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid monitoring JSON" });
        return z.NEVER;
      }
    })
    .pipe(
      z.strictObject({
        url: z.url({ protocol: /^https?$/ }).refine((value) => {
          const u = new URL(value);
          return !(u.username || u.password || u.search || u.hash);
        }),
        targets: probeTargets,
      }),
    )
    .optional(),
  KEYWAY_VERSION: z
    .string()
    .regex(/^[a-zA-Z0-9._+-]{1,40}$/)
    .optional(),
  PUBLIC_ORIGIN: z
    .string()
    .url()
    .refine(
      (value) => parseUrl(value)?.origin === value,
      "PUBLIC_ORIGIN must be an origin without a path",
    )
    .refine((value) => {
      const url = parseUrl(value);
      return url?.protocol === "https:" || ["127.0.0.1", "localhost"].includes(url?.hostname ?? "");
    }, "PUBLIC_ORIGIN requires HTTPS"),
  OTP_SECRET: z.string().min(32),
  PORT: port(3001),
  HOST: z.ipv4().default("127.0.0.1"),
  // Encrypts authenticator (TOTP) seeds: 32 random bytes, base64. Without it TOTP stays off.
  MFA_ENCRYPTION_KEY: z.string().optional(),
});

const proxySchema = z.object({
  // Forwarded addresses are accepted only from these exact socket peers.
  TRUSTED_PROXY_IPS: z
    .string()
    .default("127.0.0.1,::1")
    .transform((value) => value.split(",").map((ip) => ip.trim()))
    .pipe(z.array(z.union([z.ipv4(), z.ipv6()]))),
  AUTOMATION_ENABLED: flag("false"),
  TRUST_PROXY: flag("false"),
});

/** Application icons. The endpoint and region may be set alone; the bucket credentials go together. */
const s3Schema = z
  .object({
    S3_ENDPOINT: z
      .url()
      .refine((value) => {
        const url = parseUrl(value);
        return (
          !!url &&
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        );
      }, "S3_ENDPOINT must be a plain http(s) URL without credentials, query or fragment")
      .optional(),
    S3_REGION: z.string().min(1).default("us-east-1"),
    S3_BUCKET: z.string().min(3).max(63).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_FORCE_PATH_STYLE: flag("true"),
  })
  .superRefine(
    setTogether("icon storage (S3)", ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]),
  );

/** VAPID keys (base64url). Push stays off until both keys are set. */
const webPushSchema = z
  .object({
    WEB_PUSH_PUBLIC_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{87}$/)
      .optional(),
    WEB_PUSH_PRIVATE_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
    /** The VAPID contact push services may use about this sender. */
    WEB_PUSH_SUBJECT: z
      .string()
      .regex(/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/)
      .default("mailto:admin@example.com"),
  })
  .superRefine(setTogether("Web Push", ["WEB_PUSH_PUBLIC_KEY", "WEB_PUSH_PRIVATE_KEY"]));

/**
 * Email sign-in codes and invite emails, through Resend (https://resend.com) or any SMTP server.
 * One provider plus a sender, or nothing; without them Keyway sends nothing and invite links
 * are copied by hand.
 */
const mailSchema = z
  .object({
    RESEND_API_KEY: z
      .string()
      .regex(/^re_[A-Za-z0-9_]{8,}$/)
      .optional(),
    /**
     * `smtps://user:pass@smtp.example.com:465` or `smtp://user:pass@smtp.example.com:587`
     * (STARTTLS). Percent-encode special characters.
     */
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    /** The sender, on a domain verified in Resend or allowed by the SMTP server: `Keyway <keyway@example.com>` or an address. */
    MAIL_FROM: z
      .string()
      .regex(/^(?:[^<>\r\n]{1,64} <[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/)
      .optional(),
  })
  .superRefine((mail, ctx) => {
    if (mail.RESEND_API_KEY && mail.SMTP_URL)
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "Choose RESEND_API_KEY or SMTP_URL, not both",
      });
    const provider = Boolean(mail.RESEND_API_KEY || mail.SMTP_URL);
    if (provider !== Boolean(mail.MAIL_FROM))
      ctx.addIssue({
        code: "custom",
        path: ["MAIL_FROM"],
        message: provider
          ? "Set MAIL_FROM together with RESEND_API_KEY or SMTP_URL"
          : "MAIL_FROM needs RESEND_API_KEY or SMTP_URL",
      });
  });

const generateHint =
  "`node scripts/generate-env.mjs` generates these; copy its OIDC_ lines into .env.";
const oidcKeys = ["OIDC_ISSUER", "OIDC_COOKIE_KEYS", "OIDC_JWKS_JSON"] as const;
const parsesAs =
  <T>(schema: z.ZodType<T>) =>
  (value: string) => {
    try {
      return schema.safeParse(JSON.parse(value)).success;
    } catch {
      return false;
    }
  };

/**
 * The built-in OIDC and SAML identity providers. OIDC_ISSUER, OIDC_COOKIE_KEYS and
 * OIDC_JWKS_JSON turn OIDC on together; OIDC_STORAGE_KEY encrypts application sign-in secrets
 * for either protocol. Their issuers are checked against PUBLIC_ORIGIN below.
 */
const identityProviderSchema = z
  .object({
    OIDC_ISSUER: z
      .url()
      .refine((value) => {
        const url = parseUrl(value);
        return !url || (url.pathname === "/" && !url.search && !url.hash);
      }, "OIDC_ISSUER must be an origin without a path, such as https://keyway.example.com")
      .refine((value) => {
        const url = parseUrl(value);
        return (
          !url || url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname)
        );
      }, "OIDC_ISSUER must use https (http only on localhost)")
      .optional(),
    OIDC_PORT: port(3002),
    OIDC_STORAGE_KEY: z
      .string()
      .refine(
        (value) => Buffer.from(value, "base64").length === 32,
        `OIDC_STORAGE_KEY must be 32 random bytes in base64. ${generateHint}`,
      )
      .optional(),
    OIDC_COOKIE_KEYS: z
      .string()
      .refine(
        parsesAs(z.array(z.string().min(32)).min(2)),
        `OIDC_COOKIE_KEYS must be a JSON array of at least two random strings of 32+ characters. ${generateHint}`,
      )
      .optional(),
    OIDC_JWKS_JSON: z
      .string()
      .refine(
        parsesAs(
          z.object({
            keys: z.array(z.object({ kty: z.string(), kid: z.string(), d: z.string() })).min(1),
          }),
        ),
        `OIDC_JWKS_JSON must be a JSON Web Key Set with private signing keys. ${generateHint}`,
      )
      .optional(),
    OIDC_ACCOUNT_MAPPINGS_JSON: z
      .string()
      .transform((value, ctx): unknown => {
        try {
          return JSON.parse(value);
        } catch {
          ctx.addIssue({ code: "custom", message: "Invalid OIDC account mapping JSON" });
          return z.NEVER;
        }
      })
      .pipe(accountMappings)
      .optional(),
    OIDC_ID_TOKEN_EMAIL_JSON: z
      .string()
      .transform((value, ctx): unknown => {
        try {
          return JSON.parse(value);
        } catch {
          ctx.addIssue({ code: "custom", message: "Invalid OIDC ID token email JSON" });
          return z.NEVER;
        }
      })
      .pipe(
        z
          .array(
            z.strictObject({
              applicationId: z.uuid(),
              clientId: z.string().trim().min(1).max(256),
            }),
          )
          .max(256)
          .refine(
            (rows) =>
              new Set(rows.map((r) => r.applicationId.toLowerCase())).size === rows.length &&
              new Set(rows.map((r) => r.clientId)).size === rows.length,
            "Duplicate application or client in ID token email settings",
          ),
      )
      .optional(),
    OIDC_CLIENTS_JSON: z.string().optional(),
    SAML_ISSUER: z.string().url().optional(),
    SAML_PORT: port(3003),
  })
  .superRefine(setTogether("the OIDC identity provider", oidcKeys, generateHint))
  .superRefine((value, ctx) => {
    if ((value.OIDC_ISSUER || value.SAML_ISSUER) && value.OIDC_STORAGE_KEY === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["OIDC_STORAGE_KEY"],
        message: `${value.OIDC_ISSUER ? "OIDC_ISSUER" : "SAML_ISSUER"} needs OIDC_STORAGE_KEY, which encrypts each application's sign-in secrets. ${generateHint}`,
      });
  });

const nasApiKeys = [
  "NAS_API_ORIGIN",
  "NAS_API_USERNAME",
  "NAS_API_PASSWORD",
  "NAS_API_CA_PEM",
] as const;

/** A DSM group name Keyway may add members to and remove them from. */
const dsmGroup = (fallback: string) =>
  z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/, "Use letters, digits, '_', '.' or '-' only")
    .default(fallback);

/** Synology DSM: single sign-on, account sync and the API credentials that sync uses. */
const nasSchema = z
  .object({
    NAS_OIDC_CLIENT_ID: z.string().min(1).default("nas"),
    NAS_SYNC_ENABLED: flag("false"),
    NAS_USER_DELETION: z.enum(["notice", "disable"]).default("notice"),
    /** Every NAS member joins this group; administrators join NAS_ADMIN_GROUP as well. */
    NAS_MEMBER_GROUP: dsmGroup("keyway_members"),
    NAS_ADMIN_GROUP: dsmGroup("administrators"),
    /**
     * Starts the names of DSM accounts Keyway creates. Ends in '_' or '-' so the prefix can be
     * read back from a stored name; accounts created under an earlier prefix keep theirs.
     */
    NAS_ACCOUNT_PREFIX: z
      .string()
      .regex(
        /^[a-z][a-z0-9]{0,14}[_-]$/,
        "Use a lowercase letter, up to 14 lowercase letters or digits, then '_' or '-'",
      )
      .default("kw_"),
    /** Where members open DSM; shown in the app list and on their NAS account page. */
    NAS_DSM_URL: z.url().optional(),
    /** The SMB address in mount instructions. Never used for DSM requests or TLS. */
    NAS_SMB_HOST: z
      .hostname()
      .max(253)
      .refine(
        // Reject malformed addresses and alternative IPv4 spellings such as 127.1 or 0x7f000001.
        (host) =>
          !host.endsWith(".") && parseUrl(`https://${host}`)?.hostname === host.toLowerCase(),
        "Use a bare hostname or a dotted-decimal IPv4 address",
      )
      .optional(),
    NAS_API_ORIGIN: z
      .url()
      .refine((value) => {
        const url = parseUrl(value);
        return url?.protocol === "https:" && url.origin === value && !url.username && !url.password;
      }, "NAS_API_ORIGIN must be an exact HTTPS origin")
      .optional(),
    NAS_API_USERNAME: z.string().min(1).optional(),
    NAS_API_PASSWORD: z.string().min(32).optional(),
    NAS_API_CA_PEM: z.string().min(100).optional(),
    NAS_API_SERVERNAME: z.string().min(1).default("synology"),
  })
  .superRefine(setTogether("the NAS API", nasApiKeys))
  .superRefine((value, ctx) => {
    if (value.NAS_SYNC_ENABLED && value.NAS_API_ORIGIN === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["NAS_SYNC_ENABLED"],
        message: `NAS_SYNC_ENABLED=true needs ${nasApiKeys.join(", ")}. Set them, or set NAS_SYNC_ENABLED=false.`,
      });
    if (value.NAS_MEMBER_GROUP.toLowerCase() === value.NAS_ADMIN_GROUP.toLowerCase())
      ctx.addIssue({
        code: "custom",
        path: ["NAS_ADMIN_GROUP"],
        message: "NAS_ADMIN_GROUP must differ from NAS_MEMBER_GROUP.",
      });
  });

/**
 * Apps gateway: routes `<label>.<suffix>`. Publishing needs the suffix, the Ed25519 signing key
 * (base64 PKCS#8 DER) and the agent token; a partial set is a mistake, not "off".
 */
const gatewaySchema = z
  .object({
    APP_ROUTE_SUFFIX: hostSuffix,
    APP_ROUTE_ZONES_ENABLED: flag("false"),
    APP_ROUTE_INFRA_SUFFIX: hostSuffix,
    // Internal (LAN/VPN) routes; WAN routes stay under APP_ROUTE_SUFFIX.
    APP_ROUTE_INTERNAL_SUFFIX: hostSuffix,
    // Exact hosts an administrator may give a route instead of `<label>.<suffix>`, comma separated
    // (e.g. `docs.example.com`). Checked against the other settings in envSchema.
    APP_ROUTE_CUSTOM_HOSTS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((host) => host.trim().toLowerCase())
          .filter(Boolean),
      ),
    GATEWAY_CONFIG_SIGNING_KEY: z.string().min(40).optional(),
    GATEWAY_AGENT_TOKEN: z.string().min(32).optional(),
    GATEWAY_WAN_ADDRESS: z
      .ipv4()
      .refine((address) => !nonPublicWan.check(address, "ipv4"), "Expected a public IPv4 address")
      .optional(),
    GATEWAY_WAN_ENABLED: flag("false"),
    // Extra targets never allowed (e.g. the gateway host itself or cluster CIDRs).
    GATEWAY_BLOCKED_CIDRS: z.string().optional(),
    GATEWAY_ALLOW_ANY_UPSTREAM: flag("false"),
  })
  .superRefine(
    setTogether("the apps gateway", [
      "APP_ROUTE_SUFFIX",
      "GATEWAY_CONFIG_SIGNING_KEY",
      "GATEWAY_AGENT_TOKEN",
    ]),
  );

/** GitHub / Discord sign-in and linking; each provider needs its ID and secret. */
const socialSignInSchema = z
  .object({
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
    DISCORD_CLIENT_ID: z.string().min(1).optional(),
    DISCORD_CLIENT_SECRET: z.string().min(1).optional(),
  })
  .superRefine(setTogether("GitHub sign-in", ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"]))
  .superRefine(setTogether("Discord sign-in", ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"]));

/**
 * Cloudflare Turnstile on the email sign-in step (README, "Sign-in protection"). Both keys, or
 * neither: without them there is no human check and no script on the sign-in page.
 */
const turnstileSchema = z
  .object({
    TURNSTILE_SITE_KEY: z.string().min(1).optional(),
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  })
  .superRefine(
    setTogether(
      "the sign-in human check (Cloudflare Turnstile)",
      ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"],
      "Both come from the Turnstile widget in the Cloudflare dashboard.",
    ),
  );

const githubAppKeys = ["SYNC_GITHUB_APP_ID", "SYNC_GITHUB_INSTALLATION_ID"] as const;

/** GitHub organization sync through a GitHub App, independent of GitHub sign-in. */
const githubSyncSchema = z
  .object({
    SYNC_GITHUB_ORG: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/)
      .optional(),
    SYNC_GITHUB_APP_ID: z.string().regex(/^\d+$/).optional(),
    SYNC_GITHUB_INSTALLATION_ID: z.string().regex(/^\d+$/).optional(),
    SYNC_GITHUB_MEMBERSHIP_ENABLED: flag("false"),
    SYNC_GITHUB_ADMIN_TEAM: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,99}$/)
      .optional(),
    // 0 is manual-only until the deployment's cadence has been approved.
    SYNC_INTERVAL_MINUTES: z.coerce
      .number()
      .int()
      .min(0)
      .max(1440)
      .refine(
        (minutes) => minutes === 0 || minutes >= 15,
        "SYNC_INTERVAL_MINUTES must be 0 (manual only) or at least 15",
      )
      .default(0),
  })
  .superRefine(setTogether("the GitHub sync App", githubAppKeys))
  .superRefine((sync, ctx) => {
    const app = githubAppKeys.map((key) => sync[key]);
    if (app.some(Boolean) && !sync.SYNC_GITHUB_ORG)
      ctx.addIssue({
        code: "custom",
        path: ["SYNC_GITHUB_ORG"],
        message: "SYNC_GITHUB_ORG names the GitHub organization the App synchronizes",
      });
    if (sync.SYNC_GITHUB_MEMBERSHIP_ENABLED && !app.every(Boolean))
      ctx.addIssue({
        code: "custom",
        path: ["SYNC_GITHUB_MEMBERSHIP_ENABLED"],
        message: `SYNC_GITHUB_MEMBERSHIP_ENABLED needs ${githubAppKeys.join(", ")}`,
      });
  });

// Composition

/** Sessions are host-only cookies, so the issuers must share the dashboard's host. */
function issuersShareDashboardHost(
  config: {
    PUBLIC_ORIGIN: string;
    OIDC_ISSUER?: string | undefined;
    SAML_ISSUER?: string | undefined;
  },
  ctx: z.RefinementCtx,
) {
  const dashboardHost = parseUrl(config.PUBLIC_ORIGIN)?.hostname;
  for (const key of ["OIDC_ISSUER", "SAML_ISSUER"] as const) {
    const issuer = config[key];
    if (issuer && parseUrl(issuer)?.hostname !== dashboardHost)
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `${key} must use the same host as PUBLIC_ORIGIN for host-only sessions`,
      });
  }
}

const envSchema = serverSchema
  .and(proxySchema)
  .and(s3Schema)
  .and(webPushSchema)
  .and(mailSchema)
  .and(identityProviderSchema)
  .and(nasSchema)
  .and(gatewaySchema)
  .and(socialSignInSchema)
  .and(turnstileSchema)
  .and(githubSyncSchema)
  .superRefine(issuersShareDashboardHost)
  .superRefine(customHostsAllowed);

/**
 * The custom route hosts: valid, distinct, outside the route suffixes and never Keyway's own
 * host (PUBLIC_ORIGIN), which the other settings do not see.
 */
function customHostsAllowed(
  config: {
    PUBLIC_ORIGIN: string;
    APP_ROUTE_SUFFIX?: string | undefined;
    APP_ROUTE_INTERNAL_SUFFIX?: string | undefined;
    APP_ROUTE_INFRA_SUFFIX?: string | undefined;
    APP_ROUTE_ZONES_ENABLED: boolean;
    APP_ROUTE_CUSTOM_HOSTS: string[];
  },
  ctx: z.RefinementCtx,
) {
  const hosts = config.APP_ROUTE_CUSTOM_HOSTS;
  const fail = (message: string) =>
    ctx.addIssue({ code: "custom", path: ["APP_ROUTE_CUSTOM_HOSTS"], message });
  const infra = config.APP_ROUTE_INFRA_SUFFIX;
  if (config.APP_ROUTE_ZONES_ENABLED && !config.APP_ROUTE_SUFFIX)
    ctx.addIssue({
      code: "custom",
      path: ["APP_ROUTE_ZONES_ENABLED"],
      message: "Zoned routes require APP_ROUTE_SUFFIX.",
    });
  const wan = config.APP_ROUTE_SUFFIX,
    inside = config.APP_ROUTE_INTERNAL_SUFFIX;
  if (
    config.APP_ROUTE_ZONES_ENABLED &&
    wan &&
    inside &&
    wan !== inside &&
    (underSuffix(wan, inside) || underSuffix(inside, wan))
  )
    ctx.addIssue({
      code: "custom",
      path: ["APP_ROUTE_INTERNAL_SUFFIX"],
      message: "Zone suffixes may be the same but cannot nest.",
    });
  if (infra) {
    const others = [
      config.APP_ROUTE_SUFFIX,
      config.APP_ROUTE_INTERNAL_SUFFIX,
      parseUrl(config.PUBLIC_ORIGIN)?.hostname,
    ];
    if (
      !config.APP_ROUTE_ZONES_ENABLED ||
      others.some((name) => name && (underSuffix(name, infra) || underSuffix(infra, name)))
    )
      ctx.addIssue({
        code: "custom",
        path: ["APP_ROUTE_INFRA_SUFFIX"],
        message:
          "Enable zones and choose a separate infrastructure suffix outside the other route and dashboard domains.",
      });
  }
  if (!hosts.length) return;
  if (!config.APP_ROUTE_SUFFIX) return fail("APP_ROUTE_CUSTOM_HOSTS requires APP_ROUTE_SUFFIX.");
  if (new Set(hosts).size !== hosts.length) fail("APP_ROUTE_CUSTOM_HOSTS lists a host twice.");
  const suffixes = [config.APP_ROUTE_SUFFIX, config.APP_ROUTE_INTERNAL_SUFFIX, infra].filter(
    (suffix): suffix is string => Boolean(suffix),
  );
  const reserved = [parseUrl(config.PUBLIC_ORIGIN)?.hostname].filter((host): host is string =>
    Boolean(host),
  );
  for (const host of new Set(hosts)) {
    const problem = customHostProblem(host, { suffixes, reserved });
    if (problem === "invalid")
      fail(`APP_ROUTE_CUSTOM_HOSTS: ${host} is not a valid DNS name, such as docs.example.com.`);
    else if (problem === "under_suffix")
      fail(
        `APP_ROUTE_CUSTOM_HOSTS: ${host} is under a route suffix. Use a name outside all route suffixes.`,
      );
    else if (problem === "reserved")
      fail(`APP_ROUTE_CUSTOM_HOSTS: ${host} is the PUBLIC_ORIGIN host. Use another name.`);
  }
}

/** Spells the composed groups out as one object type. */
type Flat<T> = { [K in keyof T]: T[K] };

export type Config = Flat<z.infer<typeof envSchema>>;

// Only the inventory worker signs installation tokens. The API needs the target and identifiers
// to schedule jobs and display their status, even when the private key is mounted separately.
const inventorySchema = z
  .object({
    DATABASE_URL: databaseUrl,
    SYNC_GITHUB_PRIVATE_KEY_PEM: z.string().min(1).optional(),
  })
  .and(githubSyncSchema)
  .superRefine(
    setTogether("the GitHub sync worker", [...githubAppKeys, "SYNC_GITHUB_PRIVATE_KEY_PEM"]),
  );
export type InventoryConfig = Flat<z.infer<typeof inventorySchema>>;

/** Thrown at startup: every setting that needs fixing, one per line, each naming its variable. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

function parseSettings<T>(schema: z.ZodType<T>, source: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const lines = [
    ...new Set(
      result.error.issues.map((issue) => {
        const key = issue.path.join(".");
        return issue.message.includes(key) || !key ? issue.message : `${key}: ${issue.message}`;
      }),
    ),
  ];
  throw new ConfigError(
    `Keyway cannot start; fix these settings in .env:\n${lines.map((line) => `  - ${line}`).join("\n")}`,
  );
}

/** The worker does not receive identity, session or S3 secrets. */
export function readInventoryConfig(source: NodeJS.ProcessEnv = process.env): InventoryConfig {
  return parseSettings(inventorySchema, source);
}

export function readConfig(source: NodeJS.ProcessEnv = process.env): Config {
  return parseSettings(envSchema, source);
}
