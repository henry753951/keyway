import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { accountView, acceptablePassword, nasTierGroups, setNasPassword } from "./accounts.ts";
import {
  nasAccountSchema,
  nasLinksSchema,
  nasOverviewSchema,
  nasPasswordChangeSchema,
  nasStrengthInput,
  nasStrengthSchema,
} from "./contracts.ts";
import { nasConfigured, NasError, passwordStrength, withDsm, type NasConfig } from "./dsm.ts";
import { clearNasVault, NAS_VAULT_PURPOSE, Stale, vaultAssertionVerifier } from "./vault.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import { nasRuntime } from "./settings.ts";
import { registerNasConnectionRoutes } from "./connection-routes.ts";

const raw = (value: string) => Buffer.from(value, "base64url");
/** The Dsm links members and admins see; they follow the connection in effect. */
const linksFor = (nas: NasConfig) => ({
  dsmUrl: nas.NAS_DSM_URL ?? null,
  smbPath: nas.NAS_API_ORIGIN ? `\\\\${new URL(nas.NAS_API_ORIGIN).hostname}\\home` : null,
});

export function registerNasRoutes(context: RouteContext): void {
  const { app, db, config, origin, authenticateRequest } = context;
  const verifyVault = vaultAssertionVerifier(db, new URL(config.PUBLIC_ORIGIN).hostname, origin);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
    429: json(errorSchema),
    503: json(errorSchema),
  };
  /** Per-person request budgets across API replicas; strength checks have their own. */
  const requests = LIMITS.nasRequest;
  const strengthChecks = LIMITS.nasStrength;
  const budget = async (actorId: string, rule = requests) => !(await overLimit(db, rule, actorId));
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/nas",
      responses: { 200: json(nasOverviewSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const nas = await nasRuntime(db, config);
      const accounts = await db.nasAccount.findMany({
        include: { user: true },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      const nasApp = await db.application.findFirst({
        where: { slug: "nas" },
        select: {
          id: true,
          enabled: true,
          roles: { select: { role: { select: { key: true, label: true } } } },
        },
      });
      // Only when the app is missing: was it deleted (the audit log keeps 30 days)?
      const deleted = nasApp
        ? null
        : await db.auditEvent.findFirst({
            where: {
              action: "application.delete",
              outcome: "success",
              detail: { path: ["slug"], equals: "nas" },
            },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          });
      const active = accounts.filter(
        (account) => !account.linkedFingerprint && account.status !== "DISABLED",
      );
      return c.json(
        {
          configured: nasConfigured(nas),
          automaticSync: nas.NAS_SYNC_ENABLED,
          ...linksFor(nas),
          clientId: config.NAS_OIDC_CLIENT_ID,
          app: nasApp
            ? {
                id: nasApp.id,
                enabled: nasApp.enabled,
                clientId: config.NAS_OIDC_CLIENT_ID,
                roles: nasApp.roles.map((row) => row.role),
              }
            : null,
          appDeletedAt: deleted?.createdAt.toISOString() ?? null,
          ssoMissing: [
            ...(nas.NAS_DSM_URL ? [] : ["NAS_DSM_URL"]),
            ...(config.OIDC_ISSUER ? [] : ["OIDC_ISSUER"]),
            ...(Buffer.from(config.OIDC_STORAGE_KEY ?? "", "base64").length === 32
              ? []
              : ["OIDC_STORAGE_KEY"]),
          ],
          groups: (["MEMBER", "ADMIN"] as const).map((tier) => ({
            tier,
            groups: [...nasTierGroups(config)[tier]],
            accounts: active.filter((account) => account.tier === tier).length,
          })),
          connector: nasConfigured(nas) ? (nas.NAS_API_USERNAME ?? null) : null,
          items: accounts.map((account) => ({
            ...accountView(account),
            displayName: account.user.displayName,
            keywayUsername: account.user.username,
            userStatus: account.user.status,
          })),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/nas",
      responses: {
        200: json(
          z
            .object({
              configured: z.boolean(),
              ...nasLinksSchema,
              account: nasAccountSchema.nullable(),
            })
            .openapi("NasStatus"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const account = await db.nasAccount.findUnique({ where: { userId: auth.user.id } });
      const nas = await nasRuntime(db, config);
      return c.json(
        {
          configured: nasConfigured(nas),
          ...linksFor(nas),
          account: account ? accountView(account) : null,
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password-strength",
      request: { body: json(nasStrengthInput) },
      responses: { 200: json(nasStrengthSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Only people with a NAS account can have passwords scored by the NAS.
      if (
        !auth.user.nasTier ||
        !(await db.nasAccount.count({
          where: {
            userId: auth.user.id,
            linkedFingerprint: null,
            status: "ACTIVE",
            tier: auth.user.nasTier,
          },
        }))
      )
        return c.json({ error: "not_found" }, 404);
      if (!(await budget(auth.user.id, strengthChecks)))
        return c.json({ error: "rate_limited" }, 429);
      try {
        const { password } = c.req.valid("json");
        const nas = await nasRuntime(db, config);
        const strength = await withDsm(nas, (sid) => passwordStrength(nas, sid, password));
        return c.json(
          {
            ...strength,
            acceptable: acceptablePassword(
              password,
              [auth.user.username, auth.user.email, auth.user.displayName],
              strength,
            ),
          },
          200,
        );
      } catch {
        return c.json({ error: "nas_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/nas/password",
      request: { body: json(nasPasswordChangeSchema) },
      responses: { 200: json(nasAccountSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { password, version, vault } = c.req.valid("json");
      // The Passkey assertion that sealed the copy is also the re-check: one prompt, not two.
      const verified = vault ? await verifyVault(auth, NAS_VAULT_PURPOSE, vault) : null;
      if (verified === "prf_output_sent") return c.json({ error: "prf_output_sent" }, 400);
      if (vault && !verified) return c.json({ error: "invalid_credential" }, 400);
      const recent = isRecentlyVerified(auth);
      if (!recent && !verified) return c.json({ error: "recent_login_required" }, 403);
      if (!(await budget(auth.user.id))) return c.json({ error: "rate_limited" }, 429);
      const userId = auth.user.id;
      // Resolved before the transaction: the settings are read outside its locks.
      const nas = await nasRuntime(db, config);
      const result = await db
        .$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0))::text`;
            await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
            if (verified) {
              await verified.consume(tx);
              if (!recent) {
                // As 確認是你本人 with a Passkey: renews this session's verification time.
                const now = new Date();
                const renewed = await tx.session.updateMany({
                  where: { id: auth.sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
                  data: { verifiedAt: now, strongVerified: true },
                });
                if (renewed.count !== 1) return { error: "unauthorized" };
                await tx.auditEvent.create({
                  data: {
                    actorId: userId,
                    action: "auth.reauth",
                    targetType: "session",
                    targetId: auth.sessionId,
                    outcome: "success",
                    detail: { factor: "passkey", purpose: "nas.password" },
                  },
                });
              }
            }
            const owner = await tx.user.findUnique({ where: { id: userId } });
            const account = await tx.nasAccount.findUnique({ where: { userId } });
            if (!account || account.linkedFingerprint) return { error: "not_found" };
            if (!owner || owner.status !== "ACTIVE" || owner.nasTier !== account.tier)
              return { error: "nas_account_disabled" };
            if (account.version !== version) return { error: "nas_version_conflict" };
            let errorCode: string | null = null;
            try {
              await withDsm(nas, (sid) =>
                setNasPassword(nas, sid, account, password, [
                  auth.user.username,
                  auth.user.email,
                  auth.user.displayName,
                ]),
              );
            } catch (error) {
              errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
            }
            await tx.auditEvent.create({
              data: {
                actorId: userId,
                action: "nas.password",
                targetType: "user",
                targetId: userId,
                outcome:
                  errorCode === "nas_password_result_unknown"
                    ? "uncertain"
                    : errorCode
                      ? "failed"
                      : "success",
                detail: { errorCode },
              },
            });
            if (errorCode) {
              if (errorCode === "nas_password_result_unknown") {
                // The stored copy may no longer match what DSM has.
                await clearNasVault(tx, userId);
                await tx.nasAccount.update({
                  where: { userId },
                  data: { errorCode, version: { increment: 1 } },
                });
              }
              return { error: errorCode };
            }
            // With `vault`, the new encrypted copy is stored now; otherwise the browser stores
            // one afterwards, if the Passkey supports it.
            await clearNasVault(tx, userId);
            if (verified && vault) {
              const { sealed } = vault;
              await tx.nasPasswordVault.create({
                data: {
                  userId,
                  ciphertext: raw(sealed.ciphertext),
                  iv: raw(sealed.iv),
                  wraps: {
                    create: {
                      passkeyId: verified.passkeyId,
                      prfSalt: raw(sealed.prfSalt),
                      wrappedKey: raw(sealed.wrappedKey),
                      iv: raw(sealed.wrapIv),
                    },
                  },
                },
              });
              await tx.auditEvent.create({
                data: {
                  actorId: userId,
                  action: "nas.password.vault",
                  targetType: "passkey",
                  targetId: verified.passkeyId,
                  outcome: "success",
                },
              });
            }
            return {
              account: await tx.nasAccount.update({
                where: { userId },
                data: { passwordSetAt: new Date(), errorCode: null, version: { increment: 1 } },
              }),
            };
          },
          { timeout: 60000 },
        )
        // A challenge or Passkey counter that moved meanwhile: the assertion was used elsewhere.
        .catch((error: unknown) => {
          if (error instanceof Stale)
            return { error: "invalid_credential" as string, account: undefined };
          throw error;
        });
      if (result.error === "invalid_credential") return c.json({ error: result.error }, 400);
      if (result.error === "unauthorized") return c.json({ error: result.error }, 401);
      if (result.error)
        return c.json(
          { error: result.error },
          result.error === "not_found"
            ? 404
            : result.error === "nas_account_disabled"
              ? 403
              : result.error === "nas_version_conflict"
                ? 409
                : result.error === "nas_password_too_weak"
                  ? 400
                  : 503,
        );
      return c.json(accountView(result.account!), 200);
    },
  );
  registerNasConnectionRoutes(context);
}
