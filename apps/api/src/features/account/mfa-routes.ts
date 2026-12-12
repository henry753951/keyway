import { createRoute } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  errorSchema,
  mfaStatusSchema,
  okSchema,
  recoveryCodesSchema,
  totpCodeSchema,
  totpSetupSchema,
} from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  decryptSecret,
  encryptSecret,
  mfaKey,
  newRecoveryCodes,
  newTotpSecret,
  recoveryCodeHash,
  totpStep,
  totpUri,
} from "../../lib/mfa.ts";
import { mfaChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { completeMfaRecovery } from "../auth/mfa-recovery.ts";
import { isActiveSession, isRecentSignIn } from "../../lib/security.ts";

/** The signed-in person's authenticator (TOTP) and recovery codes. */
export function registerAccountMfaRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const key = mfaKey(config.MFA_ENCRYPTION_KEY);

  async function signedIn(c: Context, recent: boolean, allowRecovery = false) {
    const auth = await authenticateRequest(c, allowRecovery);
    if (!auth) return { error: "unauthorized", status: 401 } as const;
    if (recent && !isRecentlyVerified(auth))
      return { error: "recent_login_required", status: 403 } as const;
    return { auth };
  }

  /** Serialize credential changes with reset and recheck authorization inside the transaction. */
  async function lockedSession(
    tx: Prisma.TransactionClient,
    auth: Authenticated,
    allowRecovery = false,
  ) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${auth.user.id}::uuid FOR UPDATE`;
    const session = await tx.session.findUnique({
      where: { id: auth.sessionId },
      include: { user: true },
    });
    return isActiveSession(session, allowRecovery) &&
      session.recoveryOnly === session.user.mfaRecoveryRequired &&
      isRecentSignIn(session.verifiedAt)
      ? session
      : null;
  }

  /** Replaces the account's recovery codes and returns the new plain codes, shown once. */
  async function issueRecoveryCodes(tx: Prisma.TransactionClient, userId: string) {
    const codes = newRecoveryCodes();
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: recoveryCodeHash(config.OTP_SECRET, code) })),
    });
    return codes;
  }

  const audit = (tx: Prisma.TransactionClient, auth: Authenticated, action: string) =>
    tx.auditEvent.create({
      data: {
        actorId: auth.user.id,
        action,
        targetType: "user",
        targetId: auth.user.id,
        outcome: "success",
      },
    });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/mfa",
      responses: { 200: json(mfaStatusSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const result = await signedIn(c, false, true);
      if (!("auth" in result)) return c.json({ error: result.error }, 401);
      const userId = result.auth.user.id;
      const [totp, remaining] = await Promise.all([
        db.totpCredential.findUnique({ where: { userId } }),
        db.recoveryCode.count({ where: { userId, usedAt: null } }),
      ]);
      return c.json(
        {
          available: key !== null,
          totpEnabled: Boolean(totp?.confirmedAt),
          confirmedAt: totp?.confirmedAt?.toISOString() ?? null,
          recoveryCodesRemaining: totp?.confirmedAt ? remaining : 0,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/setup",
      responses: {
        200: json(totpSetupSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!key) return c.json({ error: "mfa_not_configured" }, 503);
      const result = await signedIn(c, true, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const { user } = auth;
      // A new, unconfirmed seed each time setup starts; nothing changes until it is confirmed.
      const secret = newTotpSecret();
      const secretCiphertext = encryptSecret(key, secret);
      const outcome = await db.$transaction(async (tx) => {
        // Setup must not overwrite a credential confirmed by a concurrent request.
        if (!(await lockedSession(tx, auth, true))) return "unauthorized";
        const existing = await tx.totpCredential.findUnique({ where: { userId: user.id } });
        if (existing?.confirmedAt) return "already_enabled";
        await tx.totpCredential.upsert({
          where: { userId: user.id },
          create: { userId: user.id, secretCiphertext },
          update: { secretCiphertext, confirmedAt: null, lastUsedStep: null },
        });
        return "ok";
      });
      if (outcome === "unauthorized") return c.json({ error: outcome }, 401);
      if (outcome === "already_enabled") return c.json({ error: outcome }, 409);
      return c.json({ secret, uri: totpUri(secret, user.username) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/confirm",
      request: { body: json(totpCodeSchema) },
      responses: {
        200: json(recoveryCodesSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!key) return c.json({ error: "mfa_not_configured" }, 503);
      const result = await signedIn(c, true, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const totp = await db.totpCredential.findUnique({ where: { userId: auth.user.id } });
      if (!totp || totp.confirmedAt) return c.json({ error: "setup_not_started" }, 400);
      const step = totpStep(
        decryptSecret(key, totp.secretCiphertext),
        c.req.valid("json").code,
        null,
      );
      if (step === null) return c.json({ error: "invalid_code" }, 400);
      const codes = await db.$transaction(async (tx) => {
        const session = await lockedSession(tx, auth, true);
        if (!session) return null;
        const confirmed = await tx.totpCredential.updateMany({
          where: {
            userId: auth.user.id,
            confirmedAt: null,
            secretCiphertext: totp.secretCiphertext,
          },
          data: { confirmedAt: new Date(), lastUsedStep: step },
        });
        if (confirmed.count !== 1) return null;
        await completeMfaRecovery(tx, {
          userId: auth.user.id,
          sessionId: auth.sessionId,
          factor: "TOTP",
        });
        await audit(tx, auth, "mfa.totp.enable");
        await notify(tx, mfaChanged, {
          recipients: [auth.user.id],
          subject: { type: "user", id: auth.user.id },
          data: { change: "enabled" },
          dedupeKey: `security.mfa_changed:enabled:${auth.sessionId}:${Date.now()}`,
          originSessions: [auth.sessionId],
        });
        return issueRecoveryCodes(tx, auth.user.id);
      });
      return codes ? c.json({ codes }, 200) : c.json({ error: "setup_not_started" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/disable",
      responses: { 200: json(okSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const disabled = await db.$transaction(async (tx) => {
        if (!(await lockedSession(tx, auth))) return false;
        await tx.totpCredential.deleteMany({ where: { userId: auth.user.id } });
        await tx.recoveryCode.deleteMany({ where: { userId: auth.user.id } });
        await tx.mfaChallenge.deleteMany({ where: { userId: auth.user.id } });
        await audit(tx, auth, "mfa.totp.disable");
        await notify(tx, mfaChanged, {
          recipients: [auth.user.id],
          subject: { type: "user", id: auth.user.id },
          data: { change: "disabled" },
          dedupeKey: `security.mfa_changed:disabled:${auth.sessionId}:${Date.now()}`,
          originSessions: [auth.sessionId],
        });
        return true;
      });
      return disabled ? c.json({ ok: true as const }, 200) : c.json({ error: "unauthorized" }, 401);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/recovery-codes",
      responses: {
        200: json(recoveryCodesSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const codes = await db.$transaction(async (tx) => {
        if (!(await lockedSession(tx, auth))) return "unauthorized";
        const totp = await tx.totpCredential.findUnique({ where: { userId: auth.user.id } });
        if (!totp?.confirmedAt) return "mfa_not_enabled";
        await audit(tx, auth, "mfa.recovery_codes.regenerate");
        await notify(tx, mfaChanged, {
          recipients: [auth.user.id],
          subject: { type: "user", id: auth.user.id },
          data: { change: "recovery_codes" },
          dedupeKey: `security.mfa_changed:recovery_codes:${auth.sessionId}:${Date.now()}`,
          originSessions: [auth.sessionId],
        });
        return issueRecoveryCodes(tx, auth.user.id);
      });
      if (codes === "unauthorized") return c.json({ error: codes }, 401);
      if (codes === "mfa_not_enabled") return c.json({ error: codes }, 409);
      return c.json({ codes }, 200);
    },
  );
}
