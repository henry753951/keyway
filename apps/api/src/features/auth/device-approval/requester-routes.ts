import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { errorSchema, okSchema, startEmailSchema, userSchema } from "../../../http/contracts.ts";
import { json, type RouteContext } from "../../../http/context.ts";
import { clientInfo, deviceLabel } from "../../../lib/device.ts";
import { LIMITS } from "../../../lib/api-policy.ts";
import { overLimit, sourceKey } from "../../../lib/rate-limit.ts";
import { challengeRequired } from "../../sign-in-protection/protection.ts";
import { equalHex, normalizedIdentity, sessionDigest } from "../../../lib/security.ts";
import type { PushSender } from "../../notifications/web-push.ts";
import { issueEmailCode } from "../email-code.ts";
import { applySignIn, createSession } from "../sign-in.ts";
import {
  CHOICE_MS,
  askDevices,
  closeRequest,
  dispatch,
  expireIfDue,
  nonceDigest,
  startRequest,
} from "./requests.ts";

/** Every start answers no sooner than this, so a lookup or a push cannot show in the timing. */
const START_FLOOR_MS = 450;
const MAX_WAIT_SECONDS = 25;

const startedSchema = z
  .object({ requestId: z.uuid(), number: z.int().min(10).max(99), expiresAt: z.iso.datetime() })
  .openapi("SignInStarted");
const askedSchema = z.object({ expiresAt: z.iso.datetime() }).openapi("SignInDevicesAsked");
const requestStateSchema = z
  .object({
    state: z.enum(["pending", "approved", "denied", "mismatch", "expired", "cancelled"]),
    /** Only with `approved`: the session cookie is set and this is the signed-in person. */
    user: userSchema.optional(),
  })
  .openapi("SignInRequestState");
const idParam = z.object({ id: z.uuid() });
const waitQuery = z.object({
  wait: z.coerce.number().int().min(0).max(MAX_WAIT_SECONDS).optional(),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The cookie that binds a sign-in request to the browser that started it. */
export const signInCookie = (origin: string) =>
  origin.startsWith("https:") ? "__Secure-keyway_signin" : "keyway_signin";
export const signInCookiePath = "/api/v1/auth/sign-in";

/**
 * The new device's side of a member sign-in after the email step. `start` (the one human
 * check) answers the same for every identity: a request, a number and the browser-binding
 * cookie. The browser then chooses 「寄送驗證碼」 (`email`) or 「用其他裝置核准」 (`devices`);
 * both answer the same for every identity too, so an account without eligible devices or an
 * unknown one looks exactly the same.
 */
export function registerSignInRequestRoutes(
  { app, db, config, mailer, protection }: RouteContext,
  deps: { sendPush: PushSender },
): void {
  const startsPerSource = LIMITS.signInApprovalStart;
  const asksPerSource = LIMITS.signInApprovalAsk;
  const pollsPerSource = LIMITS.signInApprovalPoll;
  const mailsPerSource = LIMITS.signInApprovalMail;
  const source = (c: Context) =>
    sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress);
  const secure = config.PUBLIC_ORIGIN.startsWith("https:");
  const cookieName = signInCookie(config.PUBLIC_ORIGIN);
  const cookiePath = signInCookiePath;

  /** The request, when this browser started it (its cookie carries the nonce). */
  async function ownRequest(c: Context, id: string) {
    const nonce = getCookie(c, cookieName);
    if (!nonce) return null;
    const request = await db.signInRequest.findUnique({ where: { id } });
    if (!request || !equalHex(request.nonceHash, nonceDigest(nonce))) return null;
    return request;
  }

  /** Background work after the answer: pushes and the email code never delay it. */
  function later(work: Promise<unknown>) {
    work.catch(() => process.stderr.write("Sign-in approval follow-up failed.\n"));
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/sign-in/start",
      description:
        "Starts a sign-in for any identity, after which the browser chooses `email` or `devices`. Nobody is asked and nothing is mailed yet, and the answer never says whether the account exists. With Turnstile on, send the token in `X-Keyway-Challenge` (403 `challenge_required` without one).",
      request: { body: json(startEmailSchema) },
      responses: {
        200: json(startedSchema),
        400: json(errorSchema),
        403: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const began = Date.now();
      if (await overLimit(db, startsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      // The one human check of the flow (Turnstile, `X-Keyway-Challenge`), before any lookup,
      // so it says nothing about the account. It covers both choices that follow.
      const verdict = await protection.requireHumanCheck(c, "sign_in");
      if (!verdict.ok && verdict.reason === "challenge") return challengeRequired(c);
      const identity = normalizedIdentity(c.req.valid("json").identity);
      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      // Blocked (this address, or the account after too many tries): the same answer as any
      // start, a decoy that only expires; no device is asked and no code is sent.
      const blocked = !verdict.ok || (await protection.accountBlocked(identity)) !== null;
      const user = blocked
        ? null
        : await db.user.findFirst({
            where: {
              kind: "PERSON",
              OR: [{ username: identity }, { email: identity }],
              status: { not: "DISABLED" },
            },
            select: { id: true },
          });
      const started = await db.$transaction((tx) =>
        startRequest(tx, { userId: user?.id ?? null, meta }),
      );
      setCookie(c, cookieName, started.nonce, {
        path: cookiePath,
        httpOnly: true,
        secure,
        sameSite: "Strict",
        maxAge: Math.ceil(CHOICE_MS / 1000),
      });
      await sleep(Math.max(0, START_FLOOR_MS - (Date.now() - began)));
      return c.json(
        {
          requestId: started.id,
          number: started.number,
          expiresAt: started.expiresAt.toISOString(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/sign-in/requests/{id}/devices",
      description:
        "用其他裝置核准: asks the account's recent signed-in devices to approve (once). When none can be asked, the email code is sent instead. The same answer for every identity: the number's new expiry.",
      request: { params: idParam },
      responses: { 200: json(askedSchema), 404: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const began = Date.now();
      if (await overLimit(db, asksPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      const { id } = c.req.valid("param");
      const request = await ownRequest(c, id);
      if (!request) return c.json({ error: "not_found" }, 404);
      // The account's own prompts are capped in askDevices (withinLimits): past the cap it quietly
      // mails the code instead, so the answer never tells a real account from an unknown one.
      const asked = await db.$transaction((tx) => askDevices(tx, id));
      later(dispatch(db, deps.sendPush, asked.pushes));
      if (mailer && asked.mailTo)
        later(issueEmailCode(db, config, mailer, asked.mailTo, "SIGN_IN"));
      await sleep(Math.max(0, START_FLOOR_MS - (Date.now() - began)));
      return c.json({ expiresAt: asked.expiresAt.toISOString() }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/sign-in/requests/{id}",
      description:
        "The request's state for the browser that started it, waiting up to `wait` seconds (default 25) for a change. `approved` signs this browser in (once).",
      request: { params: idParam, query: waitQuery },
      responses: {
        200: json(requestStateSchema),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      if (await overLimit(db, pollsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      const { id } = c.req.valid("param");
      const deadline = Date.now() + (c.req.valid("query").wait ?? MAX_WAIT_SECONDS) * 1000;
      let request = await ownRequest(c, id);
      if (!request) return c.json({ error: "not_found" }, 404);
      while (
        request.state === "PENDING" &&
        request.expiresAt > new Date() &&
        Date.now() < deadline
      ) {
        await sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
        request = (await db.signInRequest.findUnique({ where: { id } })) ?? request;
      }
      if (request.state === "PENDING" && request.expiresAt <= new Date()) {
        later(expireIfDue(db, id).then((pushes) => dispatch(db, deps.sendPush, pushes)));
        return c.json({ state: "expired" as const }, 200);
      }
      if (request.state !== "APPROVED")
        return c.json({ state: request.state.toLowerCase() as "pending" }, 200);
      if (request.consumedAt || !request.userId) return c.json({ error: "not_found" }, 404);

      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      const userId = request.userId;
      const approverSessionId = request.approverSessionId;
      if (!approverSessionId || request.expiresAt <= new Date())
        return c.json({ state: "expired" as const }, 200);
      const signedIn = await db.$transaction(async (tx) => {
        // Recheck both ends under the account lock. A reset, opt-out or revoked session
        // between approval and pickup must invalidate this sign-in.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${approverSessionId}::uuid FOR UPDATE`;
        const approver = await tx.session.findFirst({
          where: {
            id: approverSessionId,
            userId,
            revokedAt: null,
            recoveryOnly: false,
            acceptsSignInRequests: true,
            expiresAt: { gt: new Date() },
            user: { status: "ACTIVE", mfaRecoveryRequired: false, deviceApprovalSignIn: true },
          },
          select: { userAgent: true },
        });
        if (!approver) return null;
        const consumed = await tx.signInRequest.updateMany({
          where: {
            id,
            userId,
            approverSessionId,
            state: "APPROVED",
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { consumedAt: new Date() },
        });
        if (consumed.count !== 1) return null;
        // The approver confirmed with a Passkey on a signed-in device: no authenticator step.
        const token = await createSession(tx, {
          userId,
          method: "DEVICE",
          meta,
          approvedFrom: approverSessionId,
        });
        const session = await tx.session.findUniqueOrThrow({
          where: { tokenHash: sessionDigest(token) },
          select: { id: true },
        });
        const approvedBy = deviceLabel(approver.userAgent).slice(0, 120);
        await tx.session.update({ where: { id: session.id }, data: { approvedBy } });
        await tx.auditEvent.create({
          data: {
            actorId: userId,
            action: "auth.device_approval.sign_in",
            targetType: "session",
            targetId: session.id,
            outcome: "success",
            detail: { requestId: id, approvedBy },
          },
        });
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: { roles: { include: { role: true } } },
        });
        return { token, user };
      });
      if (!signedIn) return c.json({ error: "not_found" }, 404);
      applySignIn(c, config.PUBLIC_ORIGIN, { kind: "session", token: signedIn.token });
      protection.rememberDevice(c);
      const user = signedIn.user;
      return c.json(
        {
          state: "approved" as const,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.roles.map((row) => row.role.key),
            recoveryRequired: user.mfaRecoveryRequired,
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/sign-in/requests/{id}/email",
      description:
        "寄送驗證碼 (also 重新寄送, and 改用驗證碼 while devices are asked): mails the code and stops asking the devices. Works for 15 minutes after the start; the account's own cooldown and daily quota apply. The same answer for every identity.",
      request: { params: idParam },
      responses: { 200: json(okSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const began = Date.now();
      if (await overLimit(db, mailsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      const { id } = c.req.valid("param");
      const request = await ownRequest(c, id);
      const current = request && request.createdAt.getTime() > Date.now() - CHOICE_MS;
      if (current) {
        const userId = request.userId;
        const pushes =
          request.state === "PENDING"
            ? await db.$transaction((tx) => closeRequest(tx, id, "CANCELLED"))
            : null;
        later(dispatch(db, deps.sendPush, pushes ?? []));
        if (mailer && userId) later(issueEmailCode(db, config, mailer, userId, "SIGN_IN"));
      }
      await sleep(Math.max(0, START_FLOOR_MS - (Date.now() - began)));
      return c.json({ ok: true as const }, 200);
    },
  );
}
