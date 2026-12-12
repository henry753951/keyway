import { CLI_CLIENT_ID } from "../features/cli-access/client.ts";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { errors } from "oidc-provider";
import type { Db } from "../lib/db.ts";
import { isActiveSession } from "../lib/security.ts";
import type { Config } from "../lib/config.ts";
import { loadOidcClient, oidcClientVersions } from "../features/application-sso/settings.ts";

/** Artifacts of an Application-backed client follow that app's enablement and SSO version. */
const appBacked = (payload: AdapterPayload): payload is AdapterPayload & { clientId: string } =>
  typeof payload.clientId === "string" && payload.clientId !== CLI_CLIENT_ID;

function seal(key: Buffer, aad: string, value: AdapterPayload): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const payload = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]);
}

function open(key: Buffer, aad: string, value: Uint8Array): AdapterPayload {
  const iv = value.subarray(0, 12);
  const tag = value.subarray(12, 28);
  const cipher = createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(tag);
  const plaintext = Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]);
  return JSON.parse(plaintext.toString("utf8")) as AdapterPayload;
}

export function oidcAdapter(db: Db, key: Buffer, config?: Config): (kind: string) => Adapter {
  if (key.length !== 32) throw new Error("OIDC storage key must be 32 bytes");
  return (kind) => {
    async function get(where: {
      id?: string;
      uid?: string;
      userCode?: string;
    }): Promise<AdapterPayload | undefined> {
      if (kind === "Client" && config && where.id)
        return (await loadOidcClient(db, config, where.id)) as AdapterPayload | undefined;
      // oidc-provider checks a device code's own expiry, so an expired code still answers
      // `expired_token` (and the 代碼已過期 page) until the row is cleaned up.
      const live =
        kind === "DeviceCode"
          ? {}
          : { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] };
      const row = await db.oidcArtifact.findFirst({ where: { kind, ...where, ...live } });
      if (!row) return undefined;
      const payload = open(key, `${kind}:${row.id}`, row.ciphertext);
      if (config && appBacked(payload)) {
        const app = await db.application.findUnique({
          where: { oidcClientId: payload.clientId },
          include: { sso: true },
        });
        if (
          !app?.enabled ||
          app.sso?.revokedAt ||
          (app.sso && payload.keywaySsoVersion !== app.sso.version)
        )
          return undefined;
        delete payload.keywaySsoVersion;
      }
      if (row.consumedAt) payload.consumed = Math.floor(row.consumedAt.getTime() / 1000);
      return payload;
    }
    return {
      async upsert(id, payload, expiresIn) {
        if (config && appBacked(payload)) {
          const app = await db.application.findUnique({
            where: { oidcClientId: payload.clientId },
            include: { sso: true },
          });
          const observed = oidcClientVersions.getStore()?.get(payload.clientId);
          if (
            !app?.enabled ||
            app.sso?.revokedAt ||
            (observed !== undefined && observed !== (app.sso?.version ?? 0))
          )
            throw new errors.InvalidGrant("client credentials changed during the request");
          payload = { ...payload, keywaySsoVersion: app?.sso?.version ?? 0 };
        }
        const data = {
          ciphertext: Uint8Array.from(seal(key, `${kind}:${id}`, payload)),
          uid: payload.uid ?? null,
          userCode: payload.userCode ?? null,
          grantId: payload.grantId ?? null,
          expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
          consumedAt: null,
        };
        await db.oidcArtifact.upsert({
          where: { kind_id: { kind, id } },
          create: { kind, id, ...data },
          update: data,
        });
      },
      find: (id) => get({ id }),
      findByUid: (uid) => get({ uid }),
      findByUserCode: (userCode) => get({ userCode }),
      async consume(id) {
        const result = await db.oidcArtifact.updateMany({
          where: {
            kind,
            id,
            consumedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          data: { consumedAt: new Date() },
        });
        if (result.count !== 1)
          throw new errors.InvalidGrant("grant artifact is unavailable or already consumed");
      },
      async destroy(id) {
        await db.oidcArtifact.deleteMany({ where: { kind, id } });
      },
      async revokeByGrantId(grantId) {
        await db.session.updateMany({
          where: { revokedAt: null, cliSession: { is: { grantId } } },
          data: { revokedAt: new Date() },
        });
        await db.oidcArtifact.deleteMany({ where: { grantId } });
      },
    };
  };
}

export async function centralSessionActive(
  db: Db,
  bindings: Pick<Adapter, "find">,
  grantId: string,
  subject: string,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  const sessionId = typeof binding?.sessionId === "string" ? binding.sessionId : null;
  if (!sessionId) return false;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return isActiveSession(session) && session.userId === subject;
}
