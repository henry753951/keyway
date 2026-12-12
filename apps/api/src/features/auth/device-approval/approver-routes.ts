import { createRoute, z } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../../http/contracts.ts";
import {
  isRecentlyVerified,
  json,
  type Authenticated,
  type RouteContext,
} from "../../../http/context.ts";
import { deviceLabel } from "../../../lib/device.ts";
import { LIMITS } from "../../../lib/api-policy.ts";
import { overLimit } from "../../../lib/rate-limit.ts";
import type { PushSender } from "../../notifications/web-push.ts";
import { optionsSchema, passkeyResponseSchema, passkeyAllowList } from "../passkey.ts";
import { closeRequest, dispatch, expireIfDue } from "./requests.ts";

const PURPOSE = "APPROVE_SIGN_IN";
const purposeFor = (requestId: string, sessionId: string) => `${PURPOSE}:${requestId}:${sessionId}`;

const requestViewSchema = z
  .object({
    id: z.uuid(),
    /** The new device: "Chrome · macOS". */
    device: z.string(),
    ipAddress: z.string().nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    /** Three numbers; the one on the new device is among them. */
    choices: z.array(z.int()),
    state: z.enum(["pending", "approved", "denied", "mismatch", "expired", "cancelled"]),
    /** Whether this account has any Passkey; without one the ceremony first creates it here. */
    hasPasskey: z.boolean(),
  })
  .openapi("SignInApprovalRequest");
const numberSchema = z.object({ number: z.int().min(10).max(99) }).openapi("SignInApprovalNumber");
const approveSchema = passkeyResponseSchema
  .extend({ number: z.int().min(10).max(99) })
  .openapi("SignInApprovalAssertion");
const settingSchema = z
  .object({
    /** 用其他裝置核准登入, for the whole account. */
    enabled: z.boolean(),
    /** 這台接收登入請求, for the device making this request. */
    thisDevice: z.boolean(),
  })
  .openapi("DeviceApprovalSetting");
const idParam = z.object({ id: z.uuid() });
const acceptsSchema = z.object({ accepts: z.boolean() }).openapi("SignInRequestsSwitch");

/**
 * The approving device's side of 用其他裝置核准登入, and its two settings. A request is shown
 * only to the account's own full sessions that accept requests; approving needs the right
 * number and a Passkey of this account. A wrong number ends the request.
 */
export function registerSignInApprovalRoutes(
  { app, db, config, origin, authenticateRequest }: RouteContext,
  deps: { sendPush: PushSender },
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const optionsPerUser = LIMITS.signInApprovalOptions;

  /** A browser session that may approve (no API tokens or recovery sessions). */
  async function approver(c: Context): Promise<Authenticated | null> {
    const auth = await authenticateRequest(c);
    if (!auth || auth.via !== "cookie" || auth.recoveryRequired) return null;
    return auth;
  }
  async function accepts(sessionId: string) {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      select: { acceptsSignInRequests: true },
    });
    return session?.acceptsSignInRequests === true;
  }
  async function view(auth: Authenticated, id: string) {
    if (!auth.user.deviceApprovalSignIn || !(await accepts(auth.sessionId))) return null;
    const request = await db.signInRequest.findFirst({
      where: { id, userId: auth.user.id, reach: { not: "none" } },
    });
    if (!request) return null;
    if (request.state === "PENDING" && request.expiresAt <= new Date()) {
      await expireIfDue(db, id).then((pushes) => dispatch(db, deps.sendPush, pushes));
      request.state = "EXPIRED";
    }
    const passkeys = await db.passkeyCredential.count({ where: { userId: auth.user.id } });
    return {
      request,
      body: {
        id: request.id,
        device: deviceLabel(request.userAgent),
        ipAddress: request.ipAddress,
        createdAt: request.createdAt.toISOString(),
        expiresAt: request.expiresAt.toISOString(),
        choices: request.choices,
        state: request.state.toLowerCase() as "pending",
        hasPasskey: passkeys > 0,
      },
    };
  }
  /** Ends the request as MISMATCH and closes every prompt. */
  async function mismatch(auth: Authenticated, id: string) {
    const pushes = await db.$transaction((tx) =>
      closeRequest(tx, id, "MISMATCH", { approverSessionId: auth.sessionId }),
    );
    await dispatch(db, deps.sendPush, pushes ?? []);
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sign-in-requests",
      description:
        "Open sign-in requests this device may approve. Read on open and poll while the dashboard is visible.",
      responses: {
        200: json(z.object({ requests: z.array(requestViewSchema) })),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!(await accepts(auth.sessionId)) || !auth.user.deviceApprovalSignIn)
        return c.json({ requests: [] }, 200);
      // A foreground poll supplies presence without requiring a persistent connection.
      const now = new Date();
      await db.session.updateMany({
        where: {
          id: auth.sessionId,
          revokedAt: null,
          acceptsSignInRequests: true,
          OR: [{ streamSeenAt: null }, { streamSeenAt: { lt: new Date(now.getTime() - 60_000) } }],
        },
        data: { streamSeenAt: now },
      });
      const open = await db.signInRequest.findMany({
        where: {
          userId: auth.user.id,
          state: "PENDING",
          reach: { not: "none" },
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true },
      });
      const requests = [];
      for (const { id } of open) {
        const shown = await view(auth, id);
        if (shown) requests.push(shown.body);
      }
      return c.json({ requests }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sign-in-requests/{id}",
      request: { params: idParam },
      responses: { 200: json(requestViewSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const shown = await view(auth, c.req.valid("param").id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      return c.json(shown.body, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/options",
      description:
        "Passkey options for approving, once the right number was tapped. A wrong number ends the request (`mismatch`).",
      request: { params: idParam, body: json(numberSchema) },
      responses: {
        200: json(optionsSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const shown = await view(auth, id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      if (shown.request.state !== "PENDING") return c.json({ error: shown.body.state }, 409);
      if (c.req.valid("json").number !== shown.request.number) {
        await mismatch(auth, id);
        return c.json({ error: "mismatch" }, 409);
      }
      if (await overLimit(db, optionsPerUser, auth.user.id))
        return c.json({ error: "rate_limited" }, 429);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        select: { credentialId: true, transports: true },
      });
      if (!credentials.length) return c.json({ error: "no_passkey" }, 404);
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        timeout: 60_000,
        allowCredentials: passkeyAllowList(credentials),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: purposeFor(id, auth.sessionId),
          challenge: options.challenge,
          expiresAt: shown.request.expiresAt,
        },
      });
      return c.json({ challengeId: challenge.id, options }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/approve",
      request: { params: idParam, body: json(approveSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const shown = await view(auth, id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      if (shown.request.state !== "PENDING") return c.json({ error: shown.body.state }, 409);
      if (input.number !== shown.request.number) {
        await mismatch(auth, id);
        return c.json({ error: "mismatch" }, 409);
      }
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: purposeFor(id, auth.sessionId),
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      const credential = await db.passkeyCredential.findFirst({
        where: { credentialId: input.credential.id, userId: auth.user.id },
      });
      if (!challenge || !credential) return c.json({ error: "invalid_credential" }, 400);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: input.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: credential.credentialId,
            publicKey: new Uint8Array(credential.publicKey),
            counter: credential.counter,
            transports: credential.transports,
          },
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const pushes = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${auth.user.id}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${auth.sessionId}::uuid FOR UPDATE`;
        const now = new Date();
        const active = await tx.session.findFirst({
          where: {
            id: auth.sessionId,
            userId: auth.user.id,
            revokedAt: null,
            recoveryOnly: false,
            acceptsSignInRequests: true,
            expiresAt: { gt: now },
            user: { status: "ACTIVE", deviceApprovalSignIn: true, mfaRecoveryRequired: false },
          },
          select: { id: true },
        });
        if (!active) return null;
        const consumed = await tx.passkeyChallenge.updateMany({
          where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) return null;
        const used = await tx.passkeyCredential.updateMany({
          where: { id: credential.id, counter: credential.counter },
          data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: now },
        });
        if (used.count !== 1) return null;
        return closeRequest(tx, id, "APPROVED", { approverSessionId: auth.sessionId });
      });
      if (!pushes) return c.json({ error: "closed" }, 409);
      await dispatch(db, deps.sendPush, pushes);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/deny",
      request: { params: idParam },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      if (!(await view(auth, id))) return c.json({ error: "not_found" }, 404);
      const pushes = await db.$transaction((tx) =>
        closeRequest(tx, id, "DENIED", { approverSessionId: auth.sessionId }),
      );
      await dispatch(db, deps.sendPush, pushes ?? []);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/security/device-approval",
      responses: { 200: json(settingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      return c.json(
        { enabled: auth.user.deviceApprovalSignIn, thisDevice: await accepts(auth.sessionId) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/security/device-approval",
      description: "用其他裝置核准登入 on or off for the account. Needs a recent sign-in.",
      request: { body: json(z.object({ enabled: z.boolean() })) },
      responses: { 200: json(settingSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const { enabled } = c.req.valid("json");
      await db.$transaction([
        db.user.update({ where: { id: auth.user.id }, data: { deviceApprovalSignIn: enabled } }),
        ...(!enabled
          ? [
              db.signInRequest.updateMany({
                where: {
                  userId: auth.user.id,
                  state: { in: ["PENDING", "APPROVED"] },
                  consumedAt: null,
                  reach: { not: "none" },
                },
                data: { state: "CANCELLED", decidedAt: new Date() },
              }),
            ]
          : []),
        db.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "account.device_approval",
            targetType: "user",
            targetId: auth.user.id,
            outcome: "success",
            detail: { enabled },
          },
        }),
      ]);
      return c.json({ enabled, thisDevice: await accepts(auth.sessionId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/sessions/current/sign-in-requests",
      description: "這台接收登入請求: whether sign-in requests may come to this device.",
      request: { body: json(acceptsSchema) },
      responses: { 200: json(settingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth || auth.via !== "cookie") return c.json({ error: "unauthorized" }, 401);
      const { accepts: value } = c.req.valid("json");
      await setAccepts(auth.user.id, auth.sessionId, value, "this_device");
      return c.json({ enabled: auth.user.deviceApprovalSignIn, thisDevice: value }, 200);
    },
  );

  /**
   * One device's 接收登入請求, from 帳號安全 › 登入裝置. Only the account's own live
   * sessions. Turning it off applies at once; turning it on for another device widens who can
   * approve sign-ins, so it needs a recent identity check (this device's own switch does not).
   */
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/sessions/{id}/sign-in-requests",
      description:
        "接收登入請求 for one of my signed-in devices. Turning it on for another device needs a recent identity check (403 `recent_login_required`); turning it off applies at once. 404 for a session that is not mine, ended, or can never approve (recovery-only).",
      request: { params: idParam, body: json(acceptsSchema) },
      responses: {
        200: json(acceptsSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const { accepts: value } = c.req.valid("json");
      const session = await db.session.findFirst({
        where: {
          id,
          cliSession: null,
          userId: auth.user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          recoveryOnly: false,
        },
        select: { id: true, acceptsSignInRequests: true },
      });
      if (!session) return c.json({ error: "not_found" }, 404);
      const here = auth.via === "cookie" && id === auth.sessionId;
      if (value && !session.acceptsSignInRequests && !here && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      if (session.acceptsSignInRequests !== value)
        await setAccepts(auth.user.id, id, value, here ? "this_device" : "other_device");
      return c.json({ accepts: value }, 200);
    },
  );

  /** Saves one device's switch, audits it. */
  async function setAccepts(
    userId: string,
    sessionId: string,
    accepts: boolean,
    from: "this_device" | "other_device",
  ) {
    await db.$transaction(async (tx) => {
      await tx.session.update({
        where: { id: sessionId },
        data: { acceptsSignInRequests: accepts },
      });
      if (!accepts)
        await tx.signInRequest.updateMany({
          where: { userId, state: "APPROVED", approverSessionId: sessionId, consumedAt: null },
          data: { state: "CANCELLED", decidedAt: new Date() },
        });
      await tx.auditEvent.create({
        data: {
          actorId: userId,
          action: "session.sign_in_requests",
          targetType: "session",
          targetId: sessionId,
          outcome: "success",
          detail: { accepts, from },
        },
      });
    });
  }
}
