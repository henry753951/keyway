import { createRoute } from "@hono/zod-openapi";
import type { Config } from "../../lib/config.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { okSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { nasConfigured, NasError } from "./dsm.ts";
import {
  disconnectConnection,
  probeCertificate,
  saveConnection,
  setAutomaticSync,
  testConnection,
} from "./connection.ts";
import {
  nasCertificateSchema,
  nasConnectionErrorCodes,
  nasConnectionErrorSchema,
  type NasConnectionErrorCode,
  nasConnectionSaveSchema,
  nasConnectionSchema,
  nasProbeInputSchema,
  nasSyncInputSchema,
} from "./contracts.ts";
import { nasState, type NasState } from "./settings.ts";

/** Help for the connector account, shown wherever the DSM account is in question. */
export const NAS_ACCOUNT_ADVICE =
  "請為 Keyway 另建專用的 DSM 管理員帳號，不要使用個人帳號；此帳號不要開啟兩步驟驗證。";

const HELP: Partial<Record<NasConnectionErrorCode, string>> = {
  nas_login_failed: NAS_ACCOUNT_ADVICE,
  nas_not_administrator: NAS_ACCOUNT_ADVICE,
  nas_account_disabled_on_nas: "這個 DSM 帳號已停用。請在 DSM 啟用它，或改用其他專用的管理員帳號。",
  nas_permission_denied: "這個帳號沒有登入 DSM 的權限。請改用專用的 DSM 管理員帳號。",
  nas_two_factor_required:
    "DSM 要求兩步驟驗證。請為 Keyway 另建專用的 DSM 帳號，並且不要開啟兩步驟驗證。",
  nas_ip_blocked: "DSM 因登入失敗次數過多而封鎖了 Keyway 的位址。請稍後再試，或在 DSM 解除封鎖。",
  nas_password_expired: "這個帳號的密碼已過期。請先在 DSM 更新密碼，再回來儲存。",
  nas_certificate_changed: "DSM 的憑證已改變。請重新檢查憑證並確認指紋後再儲存。",
  nas_certificate_untrusted: "無法以提供的 CA 驗證 DSM 憑證，請確認 CA 與憑證名稱。",
  nas_address_refused: "此位址無法使用（連結本地、多播或保留位址）。",
  nas_origin_invalid: "請輸入 https://主機 或 https://主機:埠號，不含路徑。",
  nas_ca_invalid: "CA 憑證格式不正確，請貼上 PEM 格式的憑證。",
  nas_group_missing: "DSM 中找不到 Keyway 使用的群組，請先在 DSM 建立，或修改伺服器設定。",
  nas_unavailable: "無法連到 DSM，請確認位址、網路與 DSM 的 API 是否可用。",
  nas_timeout: "連到 DSM 逾時，請確認網路後再試。",
  oidc_storage_key_missing:
    "伺服器缺少 OIDC_STORAGE_KEY，無法加密 DSM 密碼。請在伺服器環境設定後再試。",
  nas_secret_unreadable:
    "已儲存的 DSM 密碼無法解密，可能是 OIDC_STORAGE_KEY 已改變。請重新儲存連線。",
  nas_managed_by_environment: "NAS 連線由伺服器的 NAS_API_* 環境變數設定，請在伺服器上變更。",
  nas_not_connected: "尚未連接 NAS。",
};

/** Status by code: input the admin can correct is 400, state to resolve first is 409. */
const CONFLICT = new Set<string>([
  "nas_certificate_changed",
  "nas_managed_by_environment",
  "nas_not_connected",
  "nas_group_missing",
  "oidc_storage_key_missing",
  "nas_secret_unreadable",
]);
const INPUT = new Set<string>([
  "nas_origin_invalid",
  "nas_address_refused",
  "nas_login_failed",
  "nas_account_disabled_on_nas",
  "nas_permission_denied",
  "nas_two_factor_required",
  "nas_ip_blocked",
  "nas_password_expired",
  "nas_not_administrator",
  "nas_certificate_untrusted",
  "nas_ca_invalid",
]);

/**
 * The stable code for a failure. Anything that is not a listed code (upstream text, unknown DSM
 * codes, SIDs, passwords) becomes `nas_unavailable`, so nothing else reaches a response.
 */
export function nasFailureCode(error: unknown): NasConnectionErrorCode {
  const code = error instanceof NasError ? error.message : "";
  return (nasConnectionErrorCodes as readonly string[]).includes(code)
    ? (code as NasConnectionErrorCode)
    : "nas_unavailable";
}

function connectionView(state: NasState, config: Config) {
  const { source, row, problem, config: runtime } = state;
  const env = source === "env";
  const trust = env
    ? config.NAS_API_CA_PEM
      ? {
          mode: "ca" as const,
          sha256: null,
          subject: null,
          issuer: null,
          validFrom: null,
          validTo: null,
          serverName: config.NAS_API_SERVERNAME,
        }
      : null
    : row
      ? {
          mode: row.trustMode === "PINNED" ? ("pinned" as const) : ("ca" as const),
          sha256: row.certSha256,
          subject: row.certSubject,
          issuer: row.certIssuer,
          validFrom: row.certValidFrom?.toISOString() ?? null,
          validTo: row.certValidTo?.toISOString() ?? null,
          serverName: row.trustMode === "CA" ? row.serverName : null,
        }
      : null;
  const issuer = config.OIDC_ISSUER ?? null;
  return {
    source,
    configured: nasConfigured(runtime),
    editable: !env,
    origin: env ? (config.NAS_API_ORIGIN ?? null) : (row?.origin ?? null),
    username: env ? (config.NAS_API_USERNAME ?? null) : (row?.username ?? null),
    passwordSaved: env ? Boolean(config.NAS_API_PASSWORD) : row !== null,
    trust,
    automaticSync: env ? config.NAS_SYNC_ENABLED : (row?.automaticSync ?? false),
    connectedAt: !env && row ? row.createdAt.toISOString() : null,
    problem,
    dsmUrl: runtime.NAS_DSM_URL ?? (row ? `${row.origin}/` : null),
    sso: {
      issuer,
      discoveryUrl: issuer ? `${issuer}/.well-known/openid-configuration` : null,
      clientId: config.NAS_OIDC_CLIENT_ID,
      redirectUri: runtime.NAS_DSM_URL ?? (row ? `${row.origin}/` : null),
      scopes: "openid profile email",
      usernameClaim: "preferred_username",
    },
    groups: { member: config.NAS_MEMBER_GROUP, admin: config.NAS_ADMIN_GROUP },
    accountAdvice: NAS_ACCOUNT_ADVICE,
  };
}

/** The audit trail of an attempt that did not change the connection (probe, test, failures). */
async function audit(
  db: Db,
  actorId: string,
  action: string,
  outcome: "success" | "failed",
  detail: Record<string, string | boolean | null>,
) {
  await db.auditEvent.create({
    data: { actorId, action, targetType: "nas_connection", targetId: "1", outcome, detail },
  });
}

export function registerNasConnectionRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const errors = {
    400: json(nasConnectionErrorSchema),
    401: json(nasConnectionErrorSchema),
    403: json(nasConnectionErrorSchema),
    409: json(nasConnectionErrorSchema),
    429: json(nasConnectionErrorSchema),
    503: json(nasConnectionErrorSchema),
  };
  const budget = async (actorId: string, rule: (typeof LIMITS)[keyof typeof LIMITS]) =>
    !(await overLimit(db, rule, actorId));
  const failure = (code: NasConnectionErrorCode) => ({
    error: code,
    ...(HELP[code] ? { help: HELP[code] } : {}),
  });
  const statusOf = (code: string): 400 | 409 | 503 =>
    CONFLICT.has(code) ? 409 : INPUT.has(code) ? 400 : 503;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/nas/connection",
      responses: { 200: json(nasConnectionSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      return c.json(connectionView(await nasState(db, config), config), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/nas/connection/probe-certificate",
      request: { body: json(nasProbeInputSchema) },
      responses: { 200: json(nasCertificateSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      if (!(await budget(auth.user.id, LIMITS.nasConnectionProbe)))
        return c.json({ error: "rate_limited" as const }, 429);
      const { origin } = c.req.valid("json");
      try {
        const certificate = await probeCertificate(origin);
        await audit(db, auth.user.id, "nas.connection.probe", "success", {
          origin,
          sha256: certificate.sha256,
        });
        return c.json({ origin, ...certificate }, 200);
      } catch (error) {
        const code = nasFailureCode(error);
        await audit(db, auth.user.id, "nas.connection.probe", "failed", {
          origin,
          errorCode: code,
        });
        return c.json(failure(code), statusOf(code));
      }
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/nas/connection",
      request: { body: json(nasConnectionSaveSchema) },
      responses: { 200: json(nasConnectionSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      if ((await nasState(db, config)).source === "env")
        return c.json(failure("nas_managed_by_environment"), 409);
      // Saving changes what Keyway signs in with: the same recent sign-in as other admin changes.
      if (!isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" as const }, 403);
      if (!(await budget(auth.user.id, LIMITS.nasConnectionChange)))
        return c.json({ error: "rate_limited" as const }, 429);
      const input = c.req.valid("json");
      try {
        await saveConnection(db, config, auth.user.id, input);
        return c.json(connectionView(await nasState(db, config), config), 200);
      } catch (error) {
        const code = nasFailureCode(error);
        await audit(db, auth.user.id, "nas.connection.save", "failed", {
          origin: input.origin,
          trust: input.trust.mode,
          errorCode: code,
        });
        return c.json(failure(code), statusOf(code));
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/nas/connection/test",
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      if (!(await budget(auth.user.id, LIMITS.nasConnectionTest)))
        return c.json({ error: "rate_limited" as const }, 429);
      try {
        await testConnection(db, config);
        await audit(db, auth.user.id, "nas.connection.test", "success", {});
        return c.json({ ok: true as const }, 200);
      } catch (error) {
        const code = nasFailureCode(error);
        await audit(db, auth.user.id, "nas.connection.test", "failed", { errorCode: code });
        return c.json(failure(code), statusOf(code));
      }
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/nas/connection",
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      if ((await nasState(db, config)).source === "env")
        return c.json(failure("nas_managed_by_environment"), 409);
      if (!isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" as const }, 403);
      if (!(await budget(auth.user.id, LIMITS.nasConnectionChange)))
        return c.json({ error: "rate_limited" as const }, 429);
      await disconnectConnection(db, auth.user.id);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/nas/connection/sync",
      request: { body: json(nasSyncInputSchema) },
      responses: { 200: json(nasConnectionSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" as const }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" as const }, 403);
      if (!(await budget(auth.user.id, LIMITS.nasConnectionChange)))
        return c.json({ error: "rate_limited" as const }, 429);
      const { enabled } = c.req.valid("json");
      try {
        await setAutomaticSync(db, config, auth.user.id, enabled);
        return c.json(connectionView(await nasState(db, config), config), 200);
      } catch (error) {
        const code = nasFailureCode(error);
        return c.json(failure(code), statusOf(code));
      }
    },
  );
}
