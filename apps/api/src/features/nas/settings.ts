import { hkdfSync } from "node:crypto";
import type { Prisma, NasConnection } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { decryptSecret, encryptSecret } from "../../lib/mfa.ts";
import type { NasConfig } from "./dsm.ts";
import type { NasTrust } from "./tls.ts";

/**
 * Where the NAS connection comes from: `env` when NAS_API_ORIGIN is set (the env settings win and
 * the web cannot change them), else the connection saved from the admin web (`database`), else
 * `none`.
 */
export type NasSource = "env" | "database" | "none";
/** Why a saved connection cannot be used, when the server setup is missing its part. */
export type NasProblem = "oidc_storage_key_missing" | "nas_secret_unreadable";
export type NasState = {
  source: NasSource;
  /** The Config the NAS code runs with; it is `configured` only when `source` is not `none`. */
  config: NasConfig;
  /** The saved row, for the database source (never sent with its password). */
  row: NasConnection | null;
  problem: NasProblem | null;
};

/**
 * A saved connection is read at most this often per process, so saving or disconnecting takes
 * effect here at once and on other replicas within this long.
 */
const CACHE_MS = 30_000;
const cache = new WeakMap<Db, { until: number; state: Promise<NasState> }>();

/**
 * The key that encrypts the saved DSM password: derived from OIDC_STORAGE_KEY (the key that
 * already encrypts application sign-in secrets), never from a key of its own.
 */
export function passwordKey(config: Config): Buffer | null {
  const root = Buffer.from(config.OIDC_STORAGE_KEY ?? "", "base64");
  if (root.length !== 32) return null;
  return Buffer.from(hkdfSync("sha256", root, Buffer.alloc(0), "keyway.nas-connection", 32));
}

/** The connection a Config runs with: the saved one, or none. */
export type StoredConnection = {
  origin: string;
  username: string;
  password: string;
  trust: NasTrust;
  automaticSync: boolean;
};

/** The Config merged with a saved connection (or with none, which turns NAS off). */
export function withStoredConnection(config: Config, stored: StoredConnection | null): NasConfig {
  if (!stored)
    return {
      ...config,
      NAS_API_ORIGIN: undefined,
      NAS_API_USERNAME: undefined,
      NAS_API_PASSWORD: undefined,
      NAS_API_CA_PEM: undefined,
      NAS_SYNC_ENABLED: false,
      NAS_TRUST: null,
    };
  return {
    ...config,
    NAS_API_ORIGIN: stored.origin,
    NAS_API_USERNAME: stored.username,
    NAS_API_PASSWORD: stored.password,
    NAS_API_CA_PEM: stored.trust.mode === "ca" ? stored.trust.caPem : undefined,
    NAS_API_SERVERNAME:
      stored.trust.mode === "ca" ? stored.trust.serverName : config.NAS_API_SERVERNAME,
    NAS_SYNC_ENABLED: stored.automaticSync,
    // Members open DSM where NAS_DSM_URL says, else at the DSM address saved here.
    NAS_DSM_URL: config.NAS_DSM_URL ?? `${stored.origin}/`,
    NAS_TRUST: stored.trust,
  };
}

function trustOf(row: NasConnection): NasTrust {
  return row.trustMode === "PINNED"
    ? { mode: "pinned", sha256: row.certSha256, certPem: row.certPem }
    : { mode: "ca", caPem: row.certPem, serverName: row.serverName ?? "synology" };
}

async function loadState(db: Db, config: Config): Promise<NasState> {
  const row = await db.nasConnection.findUnique({ where: { id: 1 } });
  if (!row)
    return { source: "none", config: withStoredConnection(config, null), row: null, problem: null };
  const key = passwordKey(config);
  if (!key)
    return {
      source: "database",
      config: withStoredConnection(config, null),
      row,
      problem: "oidc_storage_key_missing",
    };
  let password: string;
  try {
    password = decryptSecret(key, row.passwordCiphertext);
  } catch {
    return {
      source: "database",
      config: withStoredConnection(config, null),
      row,
      problem: "nas_secret_unreadable",
    };
  }
  return {
    source: "database",
    config: withStoredConnection(config, {
      origin: row.origin,
      username: row.username,
      password,
      trust: trustOf(row),
      automaticSync: row.automaticSync,
    }),
    row,
    problem: null,
  };
}

/**
 * The NAS settings in effect now: env when NAS_API_ORIGIN is set, else the saved connection.
 * Saved state is cached per process for `CACHE_MS`; `forgetNasState` drops it after a change.
 */
export function nasState(db: Db, config: Config): Promise<NasState> {
  if (config.NAS_API_ORIGIN)
    return Promise.resolve({ source: "env", config, row: null, problem: null });
  const hit = cache.get(db);
  if (hit && hit.until > Date.now()) return hit.state;
  const state = loadState(db, config);
  cache.set(db, { until: Date.now() + CACHE_MS, state });
  state.catch(() => {
    if (cache.get(db)?.state === state) cache.delete(db);
  });
  return state;
}

/** The effective NAS Config (see nasState). */
export async function nasRuntime(db: Db, config: Config): Promise<NasConfig> {
  return (await nasState(db, config)).config;
}

export function forgetNasState(db: Db): void {
  cache.delete(db);
}

export type ConnectionRecord = StoredConnection & {
  /** SHA-256 fingerprint of the pinned or CA certificate. */
  sha256: string;
  subject: string | null;
  issuer: string | null;
  validFrom: Date | null;
  validTo: Date | null;
};

/** Writes the single saved connection; the password is stored only encrypted. */
export async function storeConnection(
  tx: Prisma.TransactionClient,
  config: Config,
  record: ConnectionRecord,
): Promise<void> {
  const key = passwordKey(config);
  if (!key) throw new Error("oidc_storage_key_missing");
  const data = {
    origin: record.origin,
    username: record.username,
    passwordCiphertext: encryptSecret(key, record.password),
    trustMode: record.trust.mode === "pinned" ? ("PINNED" as const) : ("CA" as const),
    certSha256: record.sha256,
    certPem: record.trust.mode === "pinned" ? record.trust.certPem : record.trust.caPem,
    certSubject: record.subject,
    certIssuer: record.issuer,
    certValidFrom: record.validFrom,
    certValidTo: record.validTo,
    serverName: record.trust.mode === "ca" ? record.trust.serverName : null,
    automaticSync: record.automaticSync,
  };
  await tx.nasConnection.upsert({
    where: { id: 1 },
    create: { id: 1, ...data },
    update: data,
  });
}
