import { X509Certificate } from "node:crypto";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  dsmEnsureGroup,
  dsmGroupExists,
  dsmInGroup,
  dsmSignIn,
  dsmSignOut,
  NasError,
  nasConfigured,
  type NasConfig,
} from "./dsm.ts";
import {
  forgetNasState,
  nasState,
  passwordKey,
  storeConnection,
  withStoredConnection,
  type StoredConnection,
} from "./settings.ts";
import type { NasConnectionErrorCode } from "./contracts.ts";
import { requestNasSync } from "./sync.ts";
import {
  describeCertificate,
  normalizeFingerprint,
  parseDsmOrigin,
  probeDsmCertificate,
  verifyDsmTrust,
  type NasTrust,
} from "./tls.ts";

/** How the admin trusts the DSM certificate, as sent: the pinned fingerprint, or a CA PEM. */
export type TrustInput =
  | { mode: "pinned"; sha256: string }
  | { mode: "ca"; caPem: string; serverName: string };

export type ConnectionInput = {
  origin: string;
  username: string;
  password: string;
  trust: TrustInput;
};

/** The DSM certificate as the admin sees it before pinning; its PEM stays server side. */
export async function probeCertificate(origin: string) {
  const certificate = await probeDsmCertificate(parseDsmOrigin(origin));
  return {
    sha256: certificate.sha256,
    subject: certificate.subject,
    issuer: certificate.issuer,
    validFrom: certificate.validFrom,
    validTo: certificate.validTo,
    selfSigned: certificate.selfSigned,
  };
}

/**
 * Trust for a save: a pinned fingerprint must match the certificate the DSM presents now, and
 * the DSM must answer a handshake under exactly that trust before anything is stored.
 */
async function resolveTrust(origin: URL, input: TrustInput) {
  if (input.mode === "pinned") {
    const presented = await probeDsmCertificate(origin);
    if (presented.sha256 !== normalizeFingerprint(input.sha256))
      throw new NasError("nas_certificate_changed");
    const trust: NasTrust = { mode: "pinned", sha256: presented.sha256, certPem: presented.pem };
    await verifyDsmTrust(origin, trust);
    return { trust, certificate: presented };
  }
  const caPem = input.caPem.replaceAll("\\n", "\n");
  let authority: X509Certificate;
  try {
    authority = new X509Certificate(caPem);
  } catch {
    throw new NasError("nas_ca_invalid");
  }
  const trust: NasTrust = { mode: "ca", caPem, serverName: input.serverName };
  await verifyDsmTrust(origin, trust);
  return { trust, certificate: describeCertificate(authority) };
}

/** DSM's sign-in error codes, as the admin can act on them (SYNO.API.Auth). */
const DSM_LOGIN_CODES: Record<string, NasConnectionErrorCode> = {
  "400": "nas_login_failed",
  "401": "nas_account_disabled_on_nas",
  "402": "nas_permission_denied",
  "403": "nas_two_factor_required",
  "404": "nas_two_factor_required",
  "406": "nas_two_factor_required",
  "407": "nas_ip_blocked",
  "410": "nas_password_expired",
};

/** Maps a failed DSM sign-in to its login error; other DSM errors keep their codes. */
function signInFailure(error: unknown): unknown {
  if (error instanceof NasError && error.message.startsWith("nas_api_"))
    return new NasError(
      DSM_LOGIN_CODES[error.message.slice("nas_api_".length)] ?? "nas_login_failed",
    );
  return error;
}

/**
 * The connector check: it signs in as the configured account, which must be a DSM administrator.
 * Saving creates the member and admin groups when they are missing; testing only reports them.
 */
export async function checkConnector(config: NasConfig, options: { createGroups: boolean }) {
  let session;
  try {
    session = await dsmSignIn(config);
  } catch (error) {
    throw signInFailure(error);
  }
  try {
    const username = config.NAS_API_USERNAME ?? "";
    if (!(await dsmInGroup(config, session, "administrators", username)))
      throw new NasError("nas_not_administrator");
    for (const group of [config.NAS_MEMBER_GROUP, config.NAS_ADMIN_GROUP]) {
      if (options.createGroups) await dsmEnsureGroup(config, session, group);
      else if (!(await dsmGroupExists(config, session, group)))
        throw new NasError("nas_group_missing");
    }
  } finally {
    await dsmSignOut(config, session);
  }
}

/** Stores a verified connection (replacing any saved one) and returns nothing secret. */
export async function saveConnection(
  db: Db,
  config: Config,
  actorId: string,
  input: ConnectionInput,
): Promise<void> {
  // Refuse before any DSM contact: without the key the password could not be stored.
  if (!passwordKey(config)) throw new NasError("oidc_storage_key_missing");
  const origin = parseDsmOrigin(input.origin);
  const { trust, certificate } = await resolveTrust(origin, input.trust);
  const existing = await db.nasConnection.findUnique({ where: { id: 1 } });
  const stored: StoredConnection = {
    origin: input.origin,
    username: input.username,
    password: input.password,
    trust,
    // Automatic sync stays as it was for the same DSM; a different DSM starts with it off.
    automaticSync: existing?.origin === input.origin ? existing.automaticSync : false,
  };
  await checkConnector(withStoredConnection(config, stored), { createGroups: true });
  await db.$transaction(async (tx) => {
    await storeConnection(tx, config, {
      ...stored,
      sha256: certificate.sha256,
      subject: certificate.subject,
      issuer: certificate.issuer,
      validFrom: certificate.validFrom ? new Date(certificate.validFrom) : null,
      validTo: certificate.validTo ? new Date(certificate.validTo) : null,
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "nas.connection.save",
        targetType: "nas_connection",
        targetId: "1",
        outcome: "success",
        detail: {
          origin: input.origin,
          trust: trust.mode,
          sha256: certificate.sha256,
          replaced: existing !== null,
        },
      },
    });
  });
  forgetNasState(db);
}

/** Removes the saved connection; the NAS accounts and DSM itself are left as they are. */
export async function disconnectConnection(db: Db, actorId: string) {
  await db.$transaction(async (tx) => {
    await tx.nasConnection.deleteMany({ where: { id: 1 } });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "nas.connection.disconnect",
        targetType: "nas_connection",
        targetId: "1",
        outcome: "success",
      },
    });
  });
  forgetNasState(db);
}

/** Turns automatic sync on or off for the saved connection. */
export async function setAutomaticSync(
  db: Db,
  config: Config,
  actorId: string,
  enabled: boolean,
): Promise<void> {
  const state = await nasState(db, config);
  if (state.source === "env") throw new NasError("nas_managed_by_environment");
  if (!state.row) throw new NasError("nas_not_connected");
  await db.$transaction(async (tx) => {
    await tx.nasConnection.updateMany({ where: { id: 1 }, data: { automaticSync: enabled } });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "nas.connection.sync",
        targetType: "nas_connection",
        targetId: "1",
        outcome: "success",
        detail: { enabled },
      },
    });
  });
  forgetNasState(db);
  if (enabled) requestNasSync();
}

/** 測試連線: signs in with the connection in effect and checks the connector's standing. */
export async function testConnection(db: Db, config: Config): Promise<void> {
  const state = await nasState(db, config);
  if (!nasConfigured(state.config)) throw new NasError(state.problem ?? "nas_not_connected");
  await checkConnector(state.config, { createGroups: false });
}
