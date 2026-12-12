import { createHash, randomBytes } from "node:crypto";
import { z } from "@hono/zod-openapi";
import type { ApiScope, Prisma } from "../../generated/prisma/client.ts";
import { API_SCOPES, scopeFromDb, scopeToDb, type ApiScopeName } from "../../lib/api-policy.ts";
import type { Db } from "../../lib/db.ts";

/**
 * Personal API tokens: a script calls the Keyway API as its owner, limited to its scopes.
 * Only the SHA-256 of the secret is kept; the secret is shown once. (Route access tokens, which
 * pass the apps gateway, live in features/access-tokens.)
 */

export const API_TOKEN_PREFIX = "kwp_";
export const API_TOKEN_MAX_DAYS = 365;
export const API_TOKEN_DEFAULT_DAYS = 90;
/** Active tokens one person may hold. */
export const API_TOKENS_PER_USER = 20;
/** `lastUsedAt` is written at most this often per token. */
const LAST_USED_EVERY_MS = 60_000;
const DAY_MS = 86_400_000;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const newSecret = () => `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
/** Whether a Bearer value is shaped like an API token (and so never a CLI OAuth token). */
export const isApiTokenValue = (value: string) =>
  value.startsWith(API_TOKEN_PREFIX) && value.length <= 128;

export const apiScopeSchema = z.enum(API_SCOPES);
export const apiTokenSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(apiScopeSchema),
    owner: z.object({ id: z.uuid(), displayName: z.string(), username: z.string() }),
    expiresAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    lastUsedFrom: z.string().nullable(),
    rotatedAt: z.iso.datetime().nullable(),
    /** After a rotation, the previous secret keeps working until then. */
    previousValidUntil: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("ApiToken");
export const createdApiTokenSchema = z
  .object({ token: z.string(), item: apiTokenSchema })
  .openapi("CreatedApiToken");
export const newApiTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(apiScopeSchema).min(1).max(API_SCOPES.length),
    /** Days until it stops working: 1–365. */
    expiresInDays: z.number().int().min(1).max(API_TOKEN_MAX_DAYS),
  })
  .strict()
  .openapi("NewApiToken");
export const rotateApiTokenSchema = z
  .object({ overlapHours: z.number().int().min(0).max(24).default(1) })
  .strict()
  .openapi("RotateApiToken");

export const apiTokenInclude = {
  user: { select: { id: true, displayName: true, username: true } },
} as const;
type Record_ = Prisma.ApiTokenGetPayload<{ include: typeof apiTokenInclude }>;

const scopeNames = (scopes: readonly ApiScope[]) =>
  scopes
    .map((scope) => scopeFromDb(scope))
    .filter((scope): scope is ApiScopeName => scope !== null)
    .sort();

export function apiTokenView(record: Record_) {
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    scopes: scopeNames(record.scopes),
    owner: record.user,
    expiresAt: record.expiresAt.toISOString(),
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    lastUsedFrom: record.lastUsedFrom,
    rotatedAt: record.rotatedAt?.toISOString() ?? null,
    previousValidUntil:
      record.previousHash && record.previousValidUntil
        ? record.previousValidUntil.toISOString()
        : null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

type Audit = { actorId: string; tokenId: string; action: string; detail?: Prisma.InputJsonValue };
const audit = (tx: Prisma.TransactionClient, entry: Audit) =>
  tx.auditEvent.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      targetType: "api_token",
      targetId: entry.tokenId,
      outcome: "success",
      ...(entry.detail === undefined ? {} : { detail: entry.detail }),
    },
  });

/** Creates a token for `userId`; null when they already hold the most active tokens. */
export async function createApiToken(
  db: Db,
  userId: string,
  input: z.infer<typeof newApiTokenSchema>,
  now = new Date(),
) {
  const token = newSecret();
  const scopes = [...new Set(input.scopes)].sort();
  const record = await db.$transaction(async (tx) => {
    // Serialises one person's creations, so the cap holds under concurrent requests.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`api-token:${userId}`}))`;
    const active = await tx.apiToken.count({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
    });
    if (active >= API_TOKENS_PER_USER) return null;
    const created = await tx.apiToken.create({
      data: {
        userId,
        name: input.name,
        prefix: token.slice(0, 10),
        tokenHash: digest(token),
        scopes: scopes.map((scope) => scopeToDb(scope) as ApiScope),
        expiresAt: new Date(now.getTime() + input.expiresInDays * DAY_MS),
      },
      include: apiTokenInclude,
    });
    await audit(tx, {
      actorId: userId,
      tokenId: created.id,
      action: "api_token.create",
      detail: { scopes, days: input.expiresInDays },
    });
    return created;
  });
  return record ? { token, item: apiTokenView(record) } : null;
}

/** A new secret; the old one keeps working for `overlapHours` (0 ends it at once). */
export async function rotateApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
  overlapHours: number,
  now = new Date(),
) {
  const token = newSecret();
  const record = await db.$transaction(async (tx) => {
    const current = await tx.apiToken.findFirst({
      where: { ...where, revokedAt: null, expiresAt: { gt: now } },
    });
    if (!current) return null;
    const changed = await tx.apiToken.updateMany({
      where: { ...where, id: current.id, tokenHash: current.tokenHash, revokedAt: null },
      data: {
        tokenHash: digest(token),
        prefix: token.slice(0, 10),
        previousHash: overlapHours > 0 ? current.tokenHash : null,
        previousValidUntil:
          overlapHours > 0 ? new Date(now.getTime() + overlapHours * 3_600_000) : null,
        rotatedAt: now,
      },
    });
    if (changed.count !== 1) return null;
    const updated = await tx.apiToken.findUniqueOrThrow({
      where: { id: current.id },
      include: apiTokenInclude,
    });
    await audit(tx, {
      actorId,
      tokenId: current.id,
      action: "api_token.rotate",
      detail: { overlapHours },
    });
    return updated;
  });
  return record ? { token, item: apiTokenView(record) } : null;
}

export async function revokeApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const token = await tx.apiToken.findFirst({ where: { ...where, revokedAt: null } });
    if (!token) return false;
    await tx.apiToken.update({
      where: { id: token.id },
      data: {
        revokedAt: new Date(),
        revokedById: actorId,
        previousHash: null,
        previousValidUntil: null,
      },
    });
    await audit(tx, {
      actorId,
      tokenId: token.id,
      action: "api_token.revoke",
      detail: { by: actorId === token.userId ? "owner" : "admin" },
    });
    return true;
  });
}

/** Who a valid API token speaks for. */
export type ApiTokenGrant = {
  id: string;
  userId: string;
  prefix: string;
  scopes: ApiScopeName[];
};

/**
 * The token a Bearer value names, while it is unrevoked and unexpired (a rotated-out secret
 * only within its overlap). Records the last use at most once a minute.
 */
export async function resolveApiToken(
  db: Db,
  value: string,
  source: string | null,
  now = new Date(),
): Promise<ApiTokenGrant | null> {
  if (!isApiTokenValue(value)) return null;
  const hash = digest(value);
  const record = await db.apiToken.findFirst({
    where: {
      revokedAt: null,
      expiresAt: { gt: now },
      OR: [{ tokenHash: hash }, { previousHash: hash, previousValidUntil: { gt: now } }],
    },
    select: { id: true, userId: true, prefix: true, scopes: true, lastUsedAt: true },
  });
  if (!record) return null;
  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() >= LAST_USED_EVERY_MS)
    await db.apiToken.updateMany({
      where: {
        id: record.id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lte: new Date(now.getTime() - LAST_USED_EVERY_MS) } },
        ],
      },
      data: { lastUsedAt: now, lastUsedFrom: source?.slice(0, 64) ?? null },
    });
  return {
    id: record.id,
    userId: record.userId,
    prefix: record.prefix,
    scopes: scopeNames(record.scopes),
  };
}

/** Clear only the overlap seen by this request. A concurrent rotation owns a new pair. */
export async function revokePreviousApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
) {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const target = await tx.apiToken.findFirst({
      where: { ...where, revokedAt: null },
      select: {
        id: true,
        tokenHash: true,
        previousHash: true,
        previousValidUntil: true,
        expiresAt: true,
      },
    });
    if (!target || (target.expiresAt && target.expiresAt <= now)) return "not_found" as const;
    if (!target.previousHash || !target.previousValidUntil || target.previousValidUntil <= now)
      return "no_previous" as const;
    const changed = await tx.apiToken.updateMany({
      where: {
        ...where,
        id: target.id,
        revokedAt: null,
        tokenHash: target.tokenHash,
        previousHash: target.previousHash,
        previousValidUntil: { gt: now },
      },
      data: { previousHash: null, previousValidUntil: null },
    });
    if (changed.count !== 1) return "no_previous" as const;
    await tx.auditEvent.create({
      data: {
        actorId,
        targetId: target.id,
        targetType: "api_token",
        action: "api_token.revoke_previous",
        outcome: "success",
      },
    });
    return "ok" as const;
  });
}
