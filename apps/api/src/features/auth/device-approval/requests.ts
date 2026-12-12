import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Prisma, SignInRequestState } from "../../../generated/prisma/client.ts";
import type { Db } from "../../../lib/db.ts";
import { deviceLabel } from "../../../lib/device.ts";
import type { PushSender } from "../../notifications/web-push.ts";

const PRESENCE_MS = 3 * 60_000;

/**
 * 用其他裝置核准登入. After the email step the person chooses
 * 「寄送驗證碼」 or 「用其他裝置核准」; the latter asks the account's recent devices, where the
 * person taps the number shown on the new device and confirms with a Passkey. Every identity
 * gets a request of the same shape, so the requester cannot tell whether an account exists: an
 * unknown one gets a decoy that only expires, and an account without eligible devices gets the
 * email code instead (`reach: "none"`).
 */

/** How long the asked devices may answer. */
export const REQUEST_MS = 120_000;
/** How long the browser may choose, resend the code or switch to it after the email step. */
export const CHOICE_MS = 15 * 60_000;
/** Recent devices: online (dashboard open) or signed in within this window, with push on. */
const RECENT_MS = 7 * 86_400_000;
const COOLDOWN_MS = 30_000;
// Prompts on the account's own devices: five an hour, however many requests it opens.
const HOURLY_LIMIT = 5;
const DAILY_LIMIT = 20;
const PUSH_TTL_SECONDS = REQUEST_MS / 1000;

export type Reach = "push" | "in_app" | "none";
export type ClientMeta = { userAgent: string | null; ipAddress: string | null };

export const nonceDigest = (nonce: string) => createHash("sha256").update(nonce).digest("hex");

/** The number to tap and two other two-digit numbers, shuffled. */
export function pickNumbers(): { number: number; choices: number[] } {
  const number = randomInt(10, 100);
  const choices = new Set([number]);
  while (choices.size < 3) choices.add(randomInt(10, 100));
  const shuffled = [...choices];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = randomInt(0, index + 1);
    [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
  }
  return { number, choices: shuffled };
}

type Eligible = {
  push: {
    sessionId: string;
    subscriptions: { id: string; endpoint: string; p256dh: string; auth: string }[];
  }[];
  inApp: string[];
};

/**
 * The devices that may be asked: live, full (not recovery) sessions that accept requests;
 * those with a push subscription and seen within 7 days get a push, and those with the dashboard open
 * right now (recent foreground poll) get it in the app.
 */
export async function eligibleDevices(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<Eligible> {
  const sessions = await tx.session.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: now },
      recoveryOnly: false,
      cliSession: null,
      acceptsSignInRequests: true,
    },
    select: {
      id: true,
      createdAt: true,
      streamSeenAt: true,
      pushSubscriptions: {
        where: { userId },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      },
    },
  });
  const recent = new Date(now.getTime() - RECENT_MS);
  const live = new Date(now.getTime() - PRESENCE_MS);
  return {
    push: sessions
      .filter(
        (session) =>
          session.pushSubscriptions.length > 0 &&
          (session.createdAt > recent ||
            (session.streamSeenAt !== null && session.streamSeenAt > recent)),
      )
      .map((session) => ({ sessionId: session.id, subscriptions: session.pushSubscriptions })),
    inApp: sessions
      .filter((session) => session.streamSeenAt !== null && session.streamSeenAt > live)
      .map((s) => s.id),
  };
}

/** Whether the account may be asked now; past these limits sign-in quietly falls back to email. */
async function withinLimits(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const asked = { userId, reach: { not: "none" } };
  const [last, hour, day] = await Promise.all([
    tx.signInRequest.findFirst({
      where: asked,
      orderBy: { askedAt: "desc" },
      select: { askedAt: true },
    }),
    tx.signInRequest.count({
      where: { ...asked, askedAt: { gt: new Date(now.getTime() - 3_600_000) } },
    }),
    tx.signInRequest.count({
      where: { ...asked, askedAt: { gt: new Date(now.getTime() - 86_400_000) } },
    }),
  ]);
  if (last?.askedAt && now.getTime() - last.askedAt.getTime() < COOLDOWN_MS) return false;
  return hour < HOURLY_LIMIT && day < DAILY_LIMIT;
}

export type Started = { id: string; nonce: string; number: number; expiresAt: Date };
type PushJob = {
  subscription: { endpoint: string; p256dh: string; auth: string };
  payload: Parameters<PushSender>[1];
};

/**
 * Creates the request for any identity after the email step (and its human check). Nobody is
 * asked and nothing is mailed yet: the browser chooses next (askDevices, or the email code).
 * `userId` is null for an unknown identity, so that request stays a decoy.
 */
export async function startRequest(
  tx: Prisma.TransactionClient,
  input: { userId: string | null; meta: ClientMeta },
): Promise<Started> {
  const now = new Date();
  const { number, choices } = pickNumbers();
  const nonce = randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const expiresAt = new Date(now.getTime() + CHOICE_MS);
  await tx.signInRequest.create({
    data: {
      id,
      userId: input.userId,
      nonceHash: nonceDigest(nonce),
      number,
      choices,
      userAgent: input.meta.userAgent?.slice(0, 400) ?? null,
      ipAddress: input.meta.ipAddress?.slice(0, 64) ?? null,
      reach: "none",
      pushedTo: [],
      expiresAt,
    },
  });
  return { id, nonce, number, expiresAt };
}

export type Asked = {
  /** The number's lifetime from now on. */
  expiresAt: Date;
  /** After commit: the prompts and the closes for replaced requests. */
  pushes: PushJob[];
  /** The account to mail a code to when nobody can be asked. */
  mailTo: string | null;
};

/**
 * 「用其他裝置核准」: asks the account's eligible devices, once per request. From here on every
 * request has the number's lifetime, decoys included, so how it ends never tells accounts
 * apart. When nobody can be asked (switched off, past the limits, no recent device) an
 * existing account gets the email code instead and the request only expires, like a decoy.
 */
export async function askDevices(tx: Prisma.TransactionClient, id: string): Promise<Asked> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REQUEST_MS);
  const nothing: Asked = { expiresAt, pushes: [], mailTo: null };
  const open = {
    id,
    state: "PENDING" as const,
    reach: "none",
    askedAt: null,
    expiresAt: { gt: now },
  };
  const request = await tx.signInRequest.findFirst({
    where: open,
    select: { userId: true, userAgent: true, ipAddress: true },
  });
  if (!request) return nothing;
  // Serialize with other requests of this account, so two asks cannot both pass the limits.
  if (request.userId)
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${request.userId}::uuid FOR UPDATE`;
  const started = await tx.signInRequest.updateMany({
    where: open,
    data: { askedAt: now, expiresAt },
  });
  if (started.count !== 1 || !request.userId) return nothing;
  const userId = request.userId;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { status: true, deviceApprovalSignIn: true, mfaRecoveryRequired: true },
  });
  if (!user || user.status === "DISABLED") return nothing;
  const devices =
    user.status === "ACTIVE" &&
    !user.mfaRecoveryRequired &&
    user.deviceApprovalSignIn &&
    (await withinLimits(tx, userId, now))
      ? await eligibleDevices(tx, userId, now)
      : { push: [], inApp: [] };
  const subscriptions = devices.push.flatMap((device) => device.subscriptions);
  if (!subscriptions.length && !devices.inApp.length) return { ...nothing, mailTo: userId };
  const reach: Reach = subscriptions.length ? "push" : "in_app";
  const pushedTo = subscriptions.map((subscription) => subscription.id);
  // One asked request per account: a newer one replaces the older (its prompts close).
  const replaced = await closeOpen(tx, userId, "CANCELLED", now, id);
  await tx.signInRequest.update({ where: { id }, data: { reach, pushedTo } });
  const device = deviceLabel(request.userAgent);
  const pushes: PushJob[] = subscriptions.map((subscription) => ({
    subscription,
    payload: {
      kind: "sign_in_request",
      requestId: id,
      title: "要讓新裝置登入嗎？",
      body: `${device} 正在登入你的帳號`,
      url: `/?sign-in-request=${id}`,
      tag: `sign-in:${id}`,
    },
  }));

  await tx.auditEvent.create({
    data: {
      actorId: null,
      action: "auth.device_approval.request",
      targetType: "user",
      targetId: userId,
      outcome: "success",
      detail: { requestId: id, reach, devices: pushedTo.length, ip: request.ipAddress },
    },
  });
  return { expiresAt, pushes: [...replaced, ...pushes], mailTo: null };
}

/**
 * The closing push that replaces a request's notification (same tag) on the devices asked,
 * except the approving sign-in's own: that page already closed its notification itself.
 */
async function closingPushes(
  tx: Prisma.TransactionClient,
  request: { id: string; pushedTo: string[] },
  approverSessionId?: string,
): Promise<PushJob[]> {
  if (!request.pushedTo.length) return [];
  const subscriptions = await tx.pushSubscription.findMany({
    where: {
      id: { in: request.pushedTo },
      ...(approverSessionId && {
        OR: [{ sessionId: null }, { sessionId: { not: approverSessionId } }],
      }),
    },
    select: { endpoint: true, p256dh: true, auth: true },
  });
  return subscriptions.map((subscription) => ({
    subscription,
    payload: {
      kind: "sign_in_closed",
      requestId: request.id,
      title: "已在其他裝置處理",
      body: "",
      url: "/",
      tag: `sign-in:${request.id}`,
    },
  }));
}

/** Ends every asked open request of an account but `keep` (a newer request replaces them). */
async function closeOpen(
  tx: Prisma.TransactionClient,
  userId: string,
  state: SignInRequestState,
  now: Date,
  keep: string,
): Promise<PushJob[]> {
  const open = await tx.signInRequest.findMany({
    where: { userId, state: "PENDING", reach: { not: "none" }, id: { not: keep } },
    select: { id: true, pushedTo: true, reach: true, expiresAt: true },
  });
  const pushes: PushJob[] = [];
  for (const request of open) {
    const ended = request.expiresAt <= now ? "EXPIRED" : state;
    const changed = await tx.signInRequest.updateMany({
      where: { id: request.id, state: "PENDING" },
      data: { state: ended, decidedAt: now },
    });

    if (changed.count === 1) pushes.push(...(await closingPushes(tx, request)));
  }
  return pushes;
}

/**
 * Moves one open request to its end state, once. Returns the closing pushes to send after
 * commit, or null when the request was no longer open (someone else ended it first).
 */
export async function closeRequest(
  tx: Prisma.TransactionClient,
  id: string,
  state: Exclude<SignInRequestState, "PENDING">,
  extra: { approverSessionId?: string } = {},
): Promise<PushJob[] | null> {
  const now = new Date();
  const ended = await tx.signInRequest.updateMany({
    where: { id, state: "PENDING", expiresAt: state === "EXPIRED" ? { lte: now } : { gt: now } },
    data: { state, decidedAt: now, ...extra },
  });
  if (ended.count !== 1) return null;
  const request = await tx.signInRequest.findUniqueOrThrow({
    where: { id },
    select: { id: true, userId: true, reach: true, pushedTo: true },
  });
  if (!request.userId || request.reach === "none") return [];

  const action = {
    APPROVED: "approve",
    DENIED: "deny",
    MISMATCH: "mismatch",
    EXPIRED: "expire",
    CANCELLED: "cancel",
  }[state];
  await tx.auditEvent.create({
    data: {
      actorId: state === "EXPIRED" || state === "CANCELLED" ? null : request.userId,
      action: `auth.device_approval.${action}`,
      targetType: "sign_in_request",
      targetId: id,
      outcome: state === "APPROVED" ? "success" : "failure",
      ...(extra.approverSessionId
        ? { detail: { approverSessionId: extra.approverSessionId } }
        : {}),
    },
  });
  return closingPushes(tx, request, extra.approverSessionId);
}

/** An open request past its time becomes EXPIRED the first time anyone reads it. */
export async function expireIfDue(db: Db, id: string): Promise<PushJob[]> {
  const request = await db.signInRequest.findUnique({
    where: { id },
    select: { state: true, expiresAt: true },
  });
  if (!request || request.state !== "PENDING" || request.expiresAt > new Date()) return [];
  return (await db.$transaction((tx) => closeRequest(tx, id, "EXPIRED"))) ?? [];
}

/**
 * Sends pushes without holding up the response: a request's timing must not depend on whether
 * the account has devices. Dead subscriptions are removed like the delivery job does.
 */
export function dispatch(db: Db, sendPush: PushSender, pushes: PushJob[]): Promise<void> {
  return Promise.all(
    pushes.map(async (job) => {
      const result = await sendPush(job.subscription, job.payload, {
        ttlSeconds: PUSH_TTL_SECONDS,
      }).catch(() => "failed" as const);
      if (result === "gone") await db.pushSubscription.deleteMany({ where: job.subscription });
    }),
  ).then(() => undefined);
}
