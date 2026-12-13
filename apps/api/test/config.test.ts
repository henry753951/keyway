import assert from "node:assert/strict";
import test from "node:test";
import { readConfig, readInventoryConfig } from "../src/lib/config.ts";

type Env = Record<string, string>;

const base: Env = {
  DATABASE_URL: "postgres://keyway:secret@127.0.0.1:5432/keyway",
  PUBLIC_ORIGIN: "https://id.example.com",
  OTP_SECRET: "o".repeat(32),
};

const s3: Env = {
  S3_BUCKET: "keyway-icons",
  S3_ACCESS_KEY_ID: "access",
  S3_SECRET_ACCESS_KEY: "secret",
};
const nas: Env = {
  NAS_API_ORIGIN: "https://nas.example.com:5001",
  NAS_API_USERNAME: "keyway",
  NAS_API_PASSWORD: "p".repeat(32),
  NAS_API_CA_PEM: "c".repeat(100),
};
const push: Env = {
  WEB_PUSH_PUBLIC_KEY: "B".repeat(87),
  WEB_PUSH_PRIVATE_KEY: "k".repeat(43),
};
/** The OIDC provider's settings, shaped like generate-env's output. */
const oidc: Env = {
  OIDC_ISSUER: "https://id.example.com",
  OIDC_STORAGE_KEY: Buffer.alloc(32, 7).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify(["c".repeat(43), "d".repeat(43)]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [{ kty: "EC", kid: "k1", d: "secret", crv: "P-256" }] }),
};
const githubApp: Env = {
  SYNC_GITHUB_APP_ID: "123",
  SYNC_GITHUB_INSTALLATION_ID: "456",
};
const signingKey = { SYNC_GITHUB_PRIVATE_KEY_PEM: "test-only" };
const githubSync: Env = { SYNC_GITHUB_ORG: "example-lab", ...githubApp };

/** Every setting given, the way a full deployment would. */
const full: Env = {
  ...base,
  ...s3,
  S3_ENDPOINT: "https://s3.example.com",
  S3_REGION: "auto",
  S3_FORCE_PATH_STYLE: "false",
  ...push,
  WEB_PUSH_SUBJECT: "https://id.example.com",
  RESEND_API_KEY: "re_abcdefgh",
  MAIL_FROM: "Keyway <keyway@example.com>",
  PORT: "4001",
  HOST: "0.0.0.0",
  ...oidc,
  OIDC_PORT: "4002",
  OIDC_CLIENTS_JSON: "[]",
  NAS_OIDC_CLIENT_ID: "dsm",
  NAS_SYNC_ENABLED: "true",
  NAS_DSM_URL: "https://nas.example.com",
  NAS_MEMBER_GROUP: "lab_members",
  NAS_ADMIN_GROUP: "lab_admins",
  NAS_ACCOUNT_PREFIX: "lab_",
  ...nas,
  NAS_API_SERVERNAME: "nas.example.com",
  SAML_ISSUER: "https://id.example.com/saml",
  SAML_PORT: "4003",
  APP_ROUTE_SUFFIX: "apps.example.com",
  APP_ROUTE_INTERNAL_SUFFIX: "lan.example.com",
  APP_ROUTE_CUSTOM_HOSTS: "docs.example.org",
  GATEWAY_CONFIG_SIGNING_KEY: "g".repeat(40),
  GATEWAY_AGENT_TOKEN: "t".repeat(32),
  GATEWAY_WAN_ADDRESS: "8.8.8.8",
  GATEWAY_WAN_ENABLED: "true",
  GATEWAY_BLOCKED_CIDRS: "10.43.0.1/32",
  GATEWAY_ALLOW_ANY_UPSTREAM: "true",
  GITHUB_CLIENT_ID: "gh-id",
  GITHUB_CLIENT_SECRET: "gh-secret",
  ...githubSync,
  SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
  SYNC_GITHUB_ADMIN_TEAM: "admins",
  SYNC_INTERVAL_MINUTES: "60",
  DISCORD_CLIENT_ID: "dc-id",
  DISCORD_CLIENT_SECRET: "dc-secret",
  MFA_ENCRYPTION_KEY: "m".repeat(44),
  TRUSTED_PROXY_IPS: "10.0.0.1, ::1",
  TRUST_PROXY: "true",
};

type Case = { name: string; env: Env; ok: boolean; mentions?: string[] };
const valid = (name: string, env: Env): Case => ({ name, env, ok: true });
const invalid = (name: string, env: Env, mentions: string[]): Case => ({
  name,
  env,
  ok: false,
  mentions,
});

const groups: Record<string, Case[]> = {
  core: [
    valid("minimal", base),
    valid("everything", full),
    invalid("no database", { ...base, DATABASE_URL: "" }, ["DATABASE_URL"]),
    invalid("short OTP secret", { ...base, OTP_SECRET: "short" }, ["OTP_SECRET"]),
    invalid("port out of range", { ...base, PORT: "70000" }, ["PORT"]),
    invalid("host not IPv4", { ...base, HOST: "localhost" }, ["HOST"]),
  ],
  "public origin": [
    valid("localhost over http", { ...base, PUBLIC_ORIGIN: "http://localhost:3000" }),
    valid("loopback over http", { ...base, PUBLIC_ORIGIN: "http://127.0.0.1:3000" }),
    invalid("http elsewhere", { ...base, PUBLIC_ORIGIN: "http://id.example.com" }, [
      "PUBLIC_ORIGIN",
    ]),
    invalid("with a path", { ...base, PUBLIC_ORIGIN: "https://id.example.com/app" }, [
      "PUBLIC_ORIGIN",
    ]),
    invalid("trailing slash", { ...base, PUBLIC_ORIGIN: "https://id.example.com/" }, [
      "PUBLIC_ORIGIN",
    ]),
    valid("issuers on the same host", {
      ...base,
      ...oidc,
      SAML_ISSUER: "https://id.example.com:8443/saml",
    }),
    invalid("OIDC issuer elsewhere", { ...base, ...oidc, OIDC_ISSUER: "https://sso.example.com" }, [
      "OIDC_ISSUER",
    ]),
    invalid("SAML issuer elsewhere", { ...base, SAML_ISSUER: "https://sso.example.com" }, [
      "SAML_ISSUER",
    ]),
  ],
  s3: [
    valid("all credentials", { ...base, ...s3 }),
    valid("endpoint alone", { ...base, S3_ENDPOINT: "http://127.0.0.1:9000" }),
    invalid("bucket alone", { ...base, S3_BUCKET: s3.S3_BUCKET! }, [
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ]),
    invalid("no secret", { ...base, ...s3, S3_SECRET_ACCESS_KEY: undefined! }, [
      "S3_SECRET_ACCESS_KEY",
    ]),
    invalid("endpoint with user", { ...base, S3_ENDPOINT: "https://u:p@s3.example.com" }, [
      "S3_ENDPOINT",
    ]),
    invalid("endpoint with query", { ...base, S3_ENDPOINT: "https://s3.example.com/?a=1" }, [
      "S3_ENDPOINT",
    ]),
    invalid("endpoint with hash", { ...base, S3_ENDPOINT: "https://s3.example.com/#a" }, [
      "S3_ENDPOINT",
    ]),
    invalid("endpoint not http", { ...base, S3_ENDPOINT: "ftp://s3.example.com" }, ["S3_ENDPOINT"]),
    invalid("path style not a boolean", { ...base, S3_FORCE_PATH_STYLE: "yes" }, [
      "S3_FORCE_PATH_STYLE",
    ]),
  ],
  nas: [
    valid("all API settings", { ...base, ...nas }),
    valid("SMB DNS host", { ...base, ...nas, NAS_SMB_HOST: "Files-1.example.test" }),
    valid("SMB IPv4 host", { ...base, ...nas, NAS_SMB_HOST: "192.0.2.8" }),
    valid("SMB host with a web-managed connection", { ...base, NAS_SMB_HOST: "files" }),
    ...[
      "",
      "smb://files",
      "https://files.example.test",
      "files/home",
      "files\\home",
      "files:445",
      "user@files",
      "files?x",
      "files#x",
      "files;id",
      "bad host",
      "-host",
      "files..test",
      "a".repeat(64),
      "2001:db8::1",
      "192.0.2.256",
      "192.000.2.1",
      "127.1",
      "0x7f000001",
    ].map((host) =>
      invalid("invalid SMB host " + JSON.stringify(host), { ...base, NAS_SMB_HOST: host }, [
        "NAS_SMB_HOST",
      ]),
    ),
    valid("DSM link alone", { ...base, NAS_DSM_URL: "https://nas.example.com" }),
    invalid("sync on without the API", { ...base, NAS_SYNC_ENABLED: "true" }, [
      "NAS_SYNC_ENABLED",
      "NAS_API_ORIGIN",
    ]),
    invalid("origin alone", { ...base, NAS_API_ORIGIN: nas.NAS_API_ORIGIN! }, [
      "NAS_API_USERNAME",
      "NAS_API_PASSWORD",
      "NAS_API_CA_PEM",
    ]),
    invalid("no CA", { ...base, ...nas, NAS_API_CA_PEM: undefined! }, ["NAS_API_CA_PEM"]),
    invalid("http origin", { ...base, ...nas, NAS_API_ORIGIN: "http://nas.example.com" }, [
      "NAS_API_ORIGIN",
    ]),
    invalid("origin with path", { ...base, ...nas, NAS_API_ORIGIN: "https://nas.example.com/" }, [
      "NAS_API_ORIGIN",
    ]),
    invalid("origin with user", { ...base, ...nas, NAS_API_ORIGIN: "https://u@nas.example.com" }, [
      "NAS_API_ORIGIN",
    ]),
    invalid("short password", { ...base, ...nas, NAS_API_PASSWORD: "short" }, ["NAS_API_PASSWORD"]),
    valid("own groups and prefix", {
      ...base,
      NAS_MEMBER_GROUP: "lab.members",
      NAS_ADMIN_GROUP: "lab-admins",
      NAS_ACCOUNT_PREFIX: "lab-",
    }),
    invalid("group with a space", { ...base, NAS_MEMBER_GROUP: "lab members" }, [
      "NAS_MEMBER_GROUP",
    ]),
    invalid("group with a quote", { ...base, NAS_ADMIN_GROUP: 'admins"' }, ["NAS_ADMIN_GROUP"]),
    invalid("same group twice", { ...base, NAS_MEMBER_GROUP: "Administrators" }, [
      "NAS_ADMIN_GROUP",
    ]),
    invalid("prefix without a separator", { ...base, NAS_ACCOUNT_PREFIX: "kw" }, [
      "NAS_ACCOUNT_PREFIX",
    ]),
    invalid("prefix with uppercase", { ...base, NAS_ACCOUNT_PREFIX: "KW_" }, [
      "NAS_ACCOUNT_PREFIX",
    ]),
    invalid("prefix starting with a digit", { ...base, NAS_ACCOUNT_PREFIX: "1_" }, [
      "NAS_ACCOUNT_PREFIX",
    ]),
    invalid("empty prefix", { ...base, NAS_ACCOUNT_PREFIX: "" }, ["NAS_ACCOUNT_PREFIX"]),
  ],
  mail: [
    valid("Resend", { ...base, RESEND_API_KEY: "re_abcdefgh", MAIL_FROM: "keyway@example.com" }),
    valid("SMTP", {
      ...base,
      SMTP_URL: "smtps://u:p@smtp.example.com:465",
      MAIL_FROM: "Keyway <keyway@example.com>",
    }),
    invalid(
      "both providers",
      {
        ...base,
        RESEND_API_KEY: "re_abcdefgh",
        SMTP_URL: "smtp://smtp.example.com:587",
        MAIL_FROM: "keyway@example.com",
      },
      ["RESEND_API_KEY", "SMTP_URL"],
    ),
    invalid("Resend without sender", { ...base, RESEND_API_KEY: "re_abcdefgh" }, ["MAIL_FROM"]),
    invalid("SMTP without sender", { ...base, SMTP_URL: "smtp://smtp.example.com" }, ["MAIL_FROM"]),
    invalid("sender without provider", { ...base, MAIL_FROM: "keyway@example.com" }, [
      "RESEND_API_KEY",
      "SMTP_URL",
    ]),
    invalid(
      "SMTP over http",
      { ...base, SMTP_URL: "http://smtp.example.com", MAIL_FROM: "a@b.c" },
      ["SMTP_URL"],
    ),
  ],
  oidc: [
    valid("generated settings", { ...base, ...oidc }),
    invalid("issuer alone", { ...base, OIDC_ISSUER: oidc.OIDC_ISSUER! }, [
      "OIDC_COOKIE_KEYS",
      "OIDC_JWKS_JSON",
      "OIDC_STORAGE_KEY",
      "generate-env",
    ]),
    invalid("keys without the issuer", { ...base, ...oidc, OIDC_ISSUER: undefined! }, [
      "OIDC_ISSUER",
    ]),
    invalid(
      "issuer with a path",
      { ...base, ...oidc, OIDC_ISSUER: "https://id.example.com/oidc" },
      ["OIDC_ISSUER"],
    ),
    invalid("issuer over http", { ...base, ...oidc, OIDC_ISSUER: "http://id.example.com" }, [
      "OIDC_ISSUER",
    ]),
    invalid("short storage key", { ...base, ...oidc, OIDC_STORAGE_KEY: "storage" }, [
      "OIDC_STORAGE_KEY",
    ]),
    invalid("cookie keys not JSON", { ...base, ...oidc, OIDC_COOKIE_KEYS: "a,b" }, [
      "OIDC_COOKIE_KEYS",
    ]),
    invalid("JWKS without private keys", { ...base, ...oidc, OIDC_JWKS_JSON: '{"keys":[]}' }, [
      "OIDC_JWKS_JSON",
    ]),
    invalid("SAML without the storage key", { ...base, SAML_ISSUER: "https://id.example.com" }, [
      "OIDC_STORAGE_KEY",
    ]),
  ],
  "web push": [
    valid("both keys", { ...base, ...push }),
    valid("subject alone", { ...base, WEB_PUSH_SUBJECT: "mailto:ops@example.com" }),
    invalid("public key alone", { ...base, WEB_PUSH_PUBLIC_KEY: push.WEB_PUSH_PUBLIC_KEY! }, [
      "WEB_PUSH_PRIVATE_KEY",
    ]),
    invalid("private key alone", { ...base, WEB_PUSH_PRIVATE_KEY: push.WEB_PUSH_PRIVATE_KEY! }, [
      "WEB_PUSH_PUBLIC_KEY",
    ]),
    invalid("bad subject", { ...base, WEB_PUSH_SUBJECT: "admin@example.com" }, [
      "WEB_PUSH_SUBJECT",
    ]),
  ],
  "github sync": [
    valid("App and organization", { ...base, ...githubSync }),
    valid("membership with App", {
      ...base,
      ...githubSync,
      SYNC_GITHUB_MEMBERSHIP_ENABLED: "true",
    }),
    valid("organization alone", { ...base, SYNC_GITHUB_ORG: "example-lab" }),
    valid("admin team alone", { ...base, SYNC_GITHUB_ADMIN_TEAM: "admins" }),
    valid("manual schedule", { ...base, SYNC_INTERVAL_MINUTES: "0" }),
    valid("15-minute schedule", { ...base, SYNC_INTERVAL_MINUTES: "15" }),
    invalid("App without organization", { ...base, ...githubApp }, ["SYNC_GITHUB_ORG"]),
    invalid("App ID alone", { ...base, SYNC_GITHUB_ORG: "lab", SYNC_GITHUB_APP_ID: "1" }, [
      "SYNC_GITHUB_INSTALLATION_ID",
    ]),
    invalid("membership without App", { ...base, SYNC_GITHUB_MEMBERSHIP_ENABLED: "true" }, [
      "SYNC_GITHUB_MEMBERSHIP_ENABLED",
    ]),
    invalid("schedule under 15 minutes", { ...base, SYNC_INTERVAL_MINUTES: "10" }, [
      "SYNC_INTERVAL_MINUTES",
    ]),
    invalid("schedule over a day", { ...base, SYNC_INTERVAL_MINUTES: "1441" }, [
      "SYNC_INTERVAL_MINUTES",
    ]),
  ],
  gateway: [
    invalid(
      "nested internal zone",
      {
        ...full,
        APP_ROUTE_ZONES_ENABLED: "true",
        APP_ROUTE_INTERNAL_SUFFIX: "in.apps.example.com",
      },
      ["APP_ROUTE_INTERNAL_SUFFIX"],
    ),
    valid("separate zone", {
      ...full,
      APP_ROUTE_ZONES_ENABLED: "true",
      APP_ROUTE_INFRA_SUFFIX: "ops.example.org",
    }),
    invalid("zones need a gateway", { ...base, APP_ROUTE_ZONES_ENABLED: "true" }, [
      "APP_ROUTE_SUFFIX",
    ]),
    invalid(
      "zones must not overlap",
      { ...full, APP_ROUTE_ZONES_ENABLED: "true", APP_ROUTE_INFRA_SUFFIX: "ops.apps.example.com" },
      ["APP_ROUTE_INFRA_SUFFIX"],
    ),
    invalid(
      "custom host inside infrastructure",
      { ...full, APP_ROUTE_ZONES_ENABLED: "true", APP_ROUTE_INFRA_SUFFIX: "example.org" },
      ["APP_ROUTE_CUSTOM_HOSTS"],
    ),
    invalid("never remove NAS data", { ...base, NAS_USER_DELETION: "delete" }, [
      "NAS_USER_DELETION",
    ]),
    invalid("suffix alone", { ...base, APP_ROUTE_SUFFIX: "apps.example.com" }, [
      "GATEWAY_CONFIG_SIGNING_KEY",
      "GATEWAY_AGENT_TOKEN",
      "remove APP_ROUTE_SUFFIX",
    ]),
    valid("public WAN address", { ...base, GATEWAY_WAN_ADDRESS: "8.8.8.8" }),
    invalid("private WAN address", { ...base, GATEWAY_WAN_ADDRESS: "10.23.45.101" }, [
      "GATEWAY_WAN_ADDRESS",
    ]),
    invalid("suffix with capitals", { ...base, APP_ROUTE_SUFFIX: "Apps.example.com" }, [
      "APP_ROUTE_SUFFIX",
    ]),
    invalid("short agent token", { ...base, GATEWAY_AGENT_TOKEN: "short" }, [
      "GATEWAY_AGENT_TOKEN",
    ]),
  ],
  "social sign-in": [
    valid("GitHub only", { ...base, GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "s" }),
    invalid("GitHub ID alone", { ...base, GITHUB_CLIENT_ID: "gh-id" }, ["GITHUB_CLIENT_SECRET"]),
    invalid("Discord secret alone", { ...base, DISCORD_CLIENT_SECRET: "dc-secret" }, [
      "DISCORD_CLIENT_ID",
    ]),
  ],
  "sign-in human check": [
    valid("both Turnstile keys", {
      ...base,
      TURNSTILE_SITE_KEY: "0x4AAAAAAA",
      TURNSTILE_SECRET_KEY: "0x4AAAAAAA-secret",
    }),
    invalid("site key alone", { ...base, TURNSTILE_SITE_KEY: "0x4AAAAAAA" }, [
      "TURNSTILE_SECRET_KEY",
      "remove TURNSTILE_SITE_KEY",
    ]),
    invalid("secret alone", { ...base, TURNSTILE_SECRET_KEY: "0x4AAAAAAA-secret" }, [
      "TURNSTILE_SITE_KEY",
    ]),
  ],
  proxy: [
    valid("IPv4 and IPv6 peers", { ...base, TRUSTED_PROXY_IPS: "10.0.0.1, ::1" }),
    invalid("peer not an address", { ...base, TRUSTED_PROXY_IPS: "proxy.local" }, [
      "TRUSTED_PROXY_IPS",
    ]),
    invalid("trust flag not a boolean", { ...base, TRUST_PROXY: "1" }, ["TRUST_PROXY"]),
  ],
};

/** Drops keys set to undefined so a case can remove one setting from a group. */
function env(source: Env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined));
}

function messageOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

for (const [group, cases] of Object.entries(groups)) {
  for (const { name, env: source, ok, mentions } of cases) {
    test(`readConfig ${group}: ${name}`, () => {
      const message = messageOf(() => readConfig(env(source)));
      if (ok) assert.equal(message, undefined);
      else {
        assert.ok(message, "expected the configuration to be rejected");
        for (const variable of mentions ?? []) assert.match(message, new RegExp(variable));
      }
    });
  }
}

test("readConfig keeps defaults and coercions", () => {
  const config = readConfig(env(base));
  assert.deepEqual(config, {
    ...base,
    S3_REGION: "us-east-1",
    S3_FORCE_PATH_STYLE: true,
    WEB_PUSH_SUBJECT: "mailto:admin@example.com",
    PORT: 3001,
    HOST: "127.0.0.1",
    OIDC_PORT: 3002,
    NAS_OIDC_CLIENT_ID: "nas",
    NAS_SYNC_ENABLED: false,
    NAS_USER_DELETION: "notice",
    APP_ROUTE_ZONES_ENABLED: false,
    NAS_MEMBER_GROUP: "keyway_members",
    NAS_ADMIN_GROUP: "administrators",
    NAS_ACCOUNT_PREFIX: "kw_",
    NAS_API_SERVERNAME: "synology",
    SAML_PORT: 3003,
    APP_ROUTE_CUSTOM_HOSTS: [],
    GATEWAY_WAN_ENABLED: false,
    GATEWAY_ALLOW_ANY_UPSTREAM: false,
    SYNC_GITHUB_MEMBERSHIP_ENABLED: false,
    SYNC_INTERVAL_MINUTES: 0,
    TRUSTED_PROXY_IPS: ["127.0.0.1", "::1"],
    AUTOMATION_ENABLED: false,
    TRUST_PROXY: false,
  });
});

test("readConfig returns every setting it was given, coerced", () => {
  const config = readConfig(env({ ...full, UNRELATED: "dropped" }));
  assert.deepEqual(config, {
    ...full,
    APP_ROUTE_CUSTOM_HOSTS: ["docs.example.org"],
    S3_FORCE_PATH_STYLE: false,
    PORT: 4001,
    OIDC_PORT: 4002,
    NAS_SYNC_ENABLED: true,
    NAS_USER_DELETION: "notice",
    APP_ROUTE_ZONES_ENABLED: false,
    SAML_PORT: 4003,
    GATEWAY_WAN_ENABLED: true,
    GATEWAY_ALLOW_ANY_UPSTREAM: true,
    SYNC_GITHUB_MEMBERSHIP_ENABLED: true,
    SYNC_INTERVAL_MINUTES: 60,
    TRUSTED_PROXY_IPS: ["10.0.0.1", "::1"],
    AUTOMATION_ENABLED: false,
    TRUST_PROXY: true,
  });
});

test("the web API drops the worker signing key even in a shared environment", () => {
  const config = readConfig(env({ ...full, ...signingKey }));
  assert.equal("SYNC_GITHUB_PRIVATE_KEY_PEM" in config, false);
  assert.equal(config.SYNC_GITHUB_APP_ID, githubSync.SYNC_GITHUB_APP_ID);
});
const inventoryBase: Env = { DATABASE_URL: base.DATABASE_URL! };

const inventoryCases: Case[] = [
  valid("database alone", inventoryBase),
  valid("App and organization", {
    ...inventoryBase,
    ...githubSync,
    ...signingKey,
    SYNC_INTERVAL_MINUTES: "30",
  }),
  invalid("worker without key", { ...inventoryBase, ...githubSync }, [
    "SYNC_GITHUB_PRIVATE_KEY_PEM",
  ]),
  invalid("worker key without identifiers", { ...inventoryBase, ...signingKey }, [
    "SYNC_GITHUB_APP_ID",
    "SYNC_GITHUB_INSTALLATION_ID",
  ]),
  invalid("App without organization", { ...inventoryBase, ...githubApp, ...signingKey }, [
    "SYNC_GITHUB_ORG",
  ]),
  invalid("partial App", { ...inventoryBase, SYNC_GITHUB_ORG: "lab", SYNC_GITHUB_APP_ID: "1" }, [
    "SYNC_GITHUB_INSTALLATION_ID",
  ]),
  invalid("membership without App", { ...inventoryBase, SYNC_GITHUB_MEMBERSHIP_ENABLED: "true" }, [
    "SYNC_GITHUB_MEMBERSHIP_ENABLED",
  ]),
  invalid("schedule under 15 minutes", { ...inventoryBase, SYNC_INTERVAL_MINUTES: "5" }, [
    "SYNC_INTERVAL_MINUTES",
  ]),
  invalid("no database", {}, ["DATABASE_URL"]),
];

for (const { name, env: source, ok, mentions } of inventoryCases) {
  test(`readInventoryConfig: ${name}`, () => {
    const message = messageOf(() => readInventoryConfig(env(source)));
    if (ok) assert.equal(message, undefined);
    else {
      assert.ok(message, "expected the configuration to be rejected");
      for (const variable of mentions ?? []) assert.match(message, new RegExp(variable));
    }
  });
}

test("readInventoryConfig ignores identity settings", () => {
  const config = readInventoryConfig(env({ ...full, ...signingKey, SYNC_INTERVAL_MINUTES: "15" }));
  assert.deepEqual(config, {
    DATABASE_URL: full.DATABASE_URL,
    ...githubSync,
    ...signingKey,
    SYNC_GITHUB_MEMBERSHIP_ENABLED: true,
    SYNC_GITHUB_ADMIN_TEAM: "admins",
    SYNC_INTERVAL_MINUTES: 15,
  });
});

test("release identifier is optional, bounded and safe for the version response", () => {
  assert.equal(readConfig(base).KEYWAY_VERSION, undefined);
  for (const value of ["local", "v1.0.0+abc"]) {
    assert.equal(readConfig({ ...base, KEYWAY_VERSION: value }).KEYWAY_VERSION, value);
  }
  for (const value of ["", "bad release", "v".repeat(41)]) {
    assert.throws(() => readConfig({ ...base, KEYWAY_VERSION: value }));
  }
});

test("ID token email accepts only explicit unique application and client pairs", () => {
  const entry = { applicationId: "99c40dbe-a71b-4408-971f-35ce30da4e19", clientId: "app-client" };
  const parse = (value: string) =>
    readConfig({ ...base, ...oidc, OIDC_ID_TOKEN_EMAIL_JSON: value });
  assert.equal(readConfig({ ...base, ...oidc }).OIDC_ID_TOKEN_EMAIL_JSON, undefined);
  assert.deepEqual(parse(JSON.stringify([entry])).OIDC_ID_TOKEN_EMAIL_JSON, [entry]);
  for (const invalid of [
    "{",
    JSON.stringify([{ clientId: entry.clientId }]),
    JSON.stringify([{ ...entry, roles: ["admin"] }]),
    JSON.stringify([entry, { ...entry, clientId: "another-client" }]),
    JSON.stringify([entry, { ...entry, applicationId: "a7249b49-9f5f-4467-9561-70b0939ca789" }]),
  ])
    assert.throws(() => parse(invalid), /OIDC_ID_TOKEN_EMAIL_JSON/);
});
