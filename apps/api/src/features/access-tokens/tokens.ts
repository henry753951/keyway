import { randomBytes } from "node:crypto";
import { z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { digestHex, TOKEN_PREFIX } from "../app-routes/gateway-access.ts";
import { routeHost, type RouteAddress, type RouteSuffixes } from "../app-routes/suffixes.ts";

/**
 * Access tokens: what they look like in the API, and creating, rotating and revoking them. The
 * routes (personal, admin, a route's own service tokens) decide who may do what.
 */

export const TOKEN_SCOPES = ["GATEWAY", "DIRECTORY"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
/** Directory API requests per minute when a token sets none. */
export const DEFAULT_DIRECTORY_RATE = 600;

export const tokenRouteSchema = z
  .object({ id: z.uuid(), name: z.string(), hostname: z.string() })
  .openapi("AccessTokenRoute");
export const accessTokenSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    kind: z.enum(["PERSONAL", "SERVICE"]),
    owner: z.object({ id: z.uuid(), displayName: z.string(), username: z.string() }).nullable(),
    routes: z.array(tokenRouteSchema),
    /** GATEWAY: accepted by the apps gateway; DIRECTORY: reads its route's app directory API. */
    scopes: z.array(z.enum(TOKEN_SCOPES)),
    rateLimit: z.number().int().nullable(),
    /** Directory API requests per minute; null uses the default (600). */
    directoryRateLimit: z.number().int().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    useCount: z.number().int(),
    rotatedAt: z.iso.datetime().nullable(),
    /** After a rotation, the previous secret keeps working until then. */
    previousValidUntil: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("AccessToken");
export const createdTokenSchema = z
  .object({ token: z.string(), item: accessTokenSchema })
  .openapi("CreatedAccessToken");
export const rotateTokenSchema = z
  .object({
    /** How long the old secret keeps working, so deployments can switch over (0–24 h). */
    overlapHours: z.number().int().min(0).max(24).default(1),
  })
  .strict()
  .openapi("RotateAccessToken");

export const tokenInclude = {
  owner: { select: { id: true, displayName: true, username: true } },
  routes: {
    select: {
      route: {
        select: {
          id: true,
          hostnameLabel: true,
          zone: true,
          namespace: true,
          customHost: true,
          ingress: true,
          application: { select: { name: true, ownerId: true } },
        },
      },
    },
  },
} as const;
export type TokenRecord = Prisma.AccessTokenGetPayload<{ include: typeof tokenInclude }>;

export function tokenView(record: TokenRecord, suffixes: RouteSuffixes | null) {
  const hostname = (route: RouteAddress) =>
    suffixes ? routeHost(suffixes, route) : route.hostnameLabel;
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    kind: record.kind,
    owner: record.owner,
    routes: record.routes.map(({ route }) => ({
      id: route.id,
      name: route.application.name,
      hostname: hostname(route),
    })),
    scopes: [...record.scopes].sort() as TokenScope[],
    rateLimit: record.rateLimit,
    directoryRateLimit: record.directoryRateLimit,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    useCount: Number(record.useCount),
    rotatedAt: record.rotatedAt?.toISOString() ?? null,
    previousValidUntil:
      record.previousHash && record.previousValidUntil
        ? record.previousValidUntil.toISOString()
        : null,
    createdAt: record.createdAt.toISOString(),
  };
}

const newSecret = () => `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

export type NewToken = {
  name: string;
  routeIds: string[];
  expiresAt: string | null;
  kind: "PERSONAL" | "SERVICE";
  rateLimit: number | null;
  scopes?: TokenScope[] | undefined;
  directoryRateLimit?: number | null | undefined;
};

/** Why a token request cannot be granted, or null. A directory token reads exactly one app. */
export function tokenProblem(input: NewToken): string | null {
  const scopes = new Set(input.scopes ?? ["GATEWAY"]);
  if (!scopes.size) return "scope_required";
  if (scopes.has("DIRECTORY") && (input.kind !== "SERVICE" || new Set(input.routeIds).size !== 1))
    return "directory_needs_one_route";
  if (input.expiresAt && new Date(input.expiresAt) <= new Date()) return "invalid_expiry";
  return null;
}

/** Creates a token; the secret is returned once and only its hash is kept. */
export async function createToken(
  db: Db,
  actorId: string,
  input: NewToken,
  suffixes: RouteSuffixes | null,
  audit: Record<string, Prisma.InputJsonValue> = {},
) {
  const ids = [...new Set(input.routeIds)];
  const scopes = [...new Set(input.scopes ?? ["GATEWAY"])].sort() as TokenScope[];
  const token = newSecret();
  const record = await db.$transaction(async (tx) => {
    const created = await tx.accessToken.create({
      data: {
        tokenHash: digestHex(token),
        prefix: token.slice(0, 10),
        name: input.name,
        kind: input.kind,
        ownerId: input.kind === "PERSONAL" ? actorId : null,
        createdById: actorId,
        rateLimit: input.rateLimit,
        directoryRateLimit: input.directoryRateLimit ?? null,
        scopes,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        routes: { create: ids.map((routeId) => ({ routeId })) },
      },
      include: tokenInclude,
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "access_token.create",
        targetType: "access_token",
        targetId: created.id,
        outcome: "success",
        detail: {
          kind: input.kind,
          routes: ids.length,
          scopes,
          expires: input.expiresAt ? "yes" : "never",
          ...audit,
        },
      },
    });
    return created;
  });
  return { token, item: tokenView(record, suffixes) };
}

/**
 * A new secret for a token. The old one keeps working for `overlapHours` (0 ends it at once),
 * so apps can switch over without downtime; a token rotated twice drops the oldest secret.
 */
export async function rotateToken(
  db: Db,
  actorId: string,
  where: Prisma.AccessTokenWhereInput,
  overlapHours: number,
  suffixes: RouteSuffixes | null,
) {
  const token = newSecret();
  const now = new Date();
  const record = await db.$transaction(async (tx) => {
    const current = await tx.accessToken.findFirst({ where: { ...where, revokedAt: null } });
    if (!current || (current.expiresAt && current.expiresAt <= now)) return null;
    const changed = await tx.accessToken.updateMany({
      where: { ...where, id: current.id, tokenHash: current.tokenHash, revokedAt: null },
      data: {
        tokenHash: digestHex(token),
        prefix: token.slice(0, 10),
        previousHash: overlapHours > 0 ? current.tokenHash : null,
        previousValidUntil:
          overlapHours > 0 ? new Date(now.getTime() + overlapHours * 3_600_000) : null,
        rotatedAt: now,
      },
    });
    if (changed.count !== 1) return null;
    const updated = await tx.accessToken.findUniqueOrThrow({
      where: { id: current.id },
      include: tokenInclude,
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "access_token.rotate",
        targetType: "access_token",
        targetId: current.id,
        outcome: "success",
        detail: { overlapHours },
      },
    });
    return updated;
  });
  return record ? { token, item: tokenView(record, suffixes) } : null;
}

export async function revokeToken(db: Db, actorId: string, where: Prisma.AccessTokenWhereInput) {
  return db.$transaction(async (tx) => {
    const token = await tx.accessToken.findFirst({ where: { ...where, revokedAt: null } });
    if (!token) return false;
    await tx.accessToken.update({
      where: { id: token.id },
      data: { revokedAt: new Date(), previousHash: null, previousValidUntil: null },
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "access_token.revoke",
        targetType: "access_token",
        targetId: token.id,
        outcome: "success",
      },
    });
    return true;
  });
}

/** Ends rotation overlaps that are over (the gateway and the directory stop accepting them). */
export async function endRotationOverlaps(db: Db, now = new Date()): Promise<number> {
  const due = { previousHash: { not: null }, previousValidUntil: { lte: now } };
  if (!(await db.accessToken.findFirst({ where: due, select: { id: true } }))) return 0;
  return (
    await db.accessToken.updateMany({
      where: due,
      data: { previousHash: null, previousValidUntil: null },
    })
  ).count;
}

/** Clear only the overlap seen by this request. A concurrent rotation owns a new pair. */
export async function revokePreviousAccessToken(
  db: Db,
  actorId: string,
  where: Prisma.AccessTokenWhereInput,
) {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const target = await tx.accessToken.findFirst({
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
    const changed = await tx.accessToken.updateMany({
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
        targetType: "access_token",
        action: "access_token.revoke_previous",
        outcome: "success",
      },
    });
    return "ok" as const;
  });
}
