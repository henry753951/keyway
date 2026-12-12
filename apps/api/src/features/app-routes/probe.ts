import { createRoute } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  probeAcceptedSchema,
  probeInputSchema,
  probeRateLimitedSchema,
  probeSchema,
} from "./contracts.ts";
import { parseCidr, parseCidrList, targetProblem } from "./gateway-config.ts";
import { probeReportSchema, type ProbeJob } from "./probe-check.ts";
import { z } from "@hono/zod-openapi";

/** An agent that reported within this long counts as online. */
export const AGENT_ONLINE_MS = 120_000;
/** Agents pick up probes younger than this; older ones are never started. */
export const PROBE_DISPATCH_MS = 15_000;
/** A probe is done by then even if an online agent never answered. */
export const PROBE_DEADLINE_MS = 30_000;
/** Results are readable for this long, then the probe reads as expired and is removed. */
export const PROBE_TTL_MS = 10 * 60_000;
/** Late answers are dropped. */
const PROBE_RESULT_MS = 60_000;
export const PROBES_PER_USER_PER_MINUTE = 10;
export const PROBES_PER_MINUTE = 60;
const BATCH = 64;

/** The newest probe's sequence number; a waiting agent wakes when it grows. */
export async function latestProbeSeq(db: Db): Promise<number> {
  const row = await db.gatewayProbe.findFirst({ orderBy: { seq: "desc" }, select: { seq: true } });
  return Number(row?.seq ?? 0);
}

/** Probes after `cursor` that are still young enough to start, oldest first. */
export async function dispatchableProbes(
  db: Db,
  cursor: number,
  now = Date.now(),
): Promise<ProbeJob[]> {
  const rows = await db.gatewayProbe.findMany({
    where: { seq: { gt: BigInt(cursor) }, createdAt: { gt: new Date(now - PROBE_DISPATCH_MS) } },
    orderBy: { seq: "asc" },
    take: BATCH,
  });
  return rows.map((row) => ({
    id: row.id,
    seq: Number(row.seq),
    scheme: row.scheme as "http" | "https",
    host: row.host,
    port: row.port,
    insecure: row.insecure,
    path: row.path,
    websocket: row.websocket,
  }));
}

/** Expired after the TTL; done once every online agent answered or the deadline passed. */
export function probeStatus(
  createdAt: number,
  answered: readonly string[],
  online: readonly string[],
  now = Date.now(),
): "pending" | "done" | "expired" {
  if (now - createdAt >= PROBE_TTL_MS) return "expired";
  if (now - createdAt >= PROBE_DEADLINE_MS) return "done";
  return online.every((agent) => answered.includes(agent)) ? "done" : "pending";
}

const retryAfter = (oldest: Date | undefined, now: number) =>
  Math.max(1, Math.ceil(((oldest?.getTime() ?? now) + 60_000 - now) / 1000));

const probeIdParam = z.object({ id: z.uuid() });

/**
 * An upstream can be checked from the gateway before a route uses it. The API
 * validates the target like an upstream and queues it; the gateway agents pick it up on
 * their access-state long poll and post fixed result codes back.
 */
export function registerProbeRoutes(
  { app, db, config }: RouteContext,
  helpers: {
    manager: (
      c: Context,
    ) => Promise<
      | { readonly auth: Authenticated }
      | { readonly response: Response & TypedResponse<{ error: string }, 401 | 403, "json"> }
    >;
    agentAllowed: (c: Context) => boolean;
  },
): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/probe",
      description:
        "Queues a reachability check of an upstream (validated like a route upstream) for every online gateway. Limited to 10 per minute per person and 60 per minute in all.",
      request: { body: json(probeInputSchema) },
      responses: {
        202: json(probeAcceptedSchema, "Queued"),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        429: json(probeRateLimitedSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      if (!config.GATEWAY_AGENT_TOKEN) return c.json({ error: "gateway_not_configured" }, 400);
      const input = c.req.valid("json");
      const networks = (await db.upstreamNetwork.findMany({ select: { cidr: true } }))
        .map((network) => parseCidr(network.cidr))
        .filter((network) => network !== null);
      const problem = targetProblem(
        input.host,
        networks,
        parseCidrList(config.GATEWAY_BLOCKED_CIDRS),
        config.GATEWAY_ALLOW_ANY_UPSTREAM,
      );
      if (problem) return c.json({ error: problem }, 400);
      const userId = result.auth.user.id;
      const outcome = await db.$transaction(async (tx) => {
        // One budget across replicas: counting and inserting happen under the same lock.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('gateway-probe-budget', 0))::text`;
        const now = Date.now();
        const since = new Date(now - 60_000);
        await tx.gatewayProbe.deleteMany({
          where: { createdAt: { lt: new Date(now - PROBE_TTL_MS) } },
        });
        const [mine, all] = await Promise.all([
          tx.gatewayProbe.findMany({
            where: { userId, createdAt: { gt: since } },
            orderBy: { createdAt: "asc" },
            select: { createdAt: true },
          }),
          tx.gatewayProbe.findMany({
            where: { createdAt: { gt: since } },
            orderBy: { createdAt: "asc" },
            select: { createdAt: true },
          }),
        ]);
        if (mine.length >= PROBES_PER_USER_PER_MINUTE)
          return { limited: retryAfter(mine[0]?.createdAt, now) };
        if (all.length >= PROBES_PER_MINUTE) return { limited: retryAfter(all[0]?.createdAt, now) };
        const probe = await tx.gatewayProbe.create({
          data: {
            userId,
            scheme: input.scheme,
            host: input.host,
            port: input.port,
            insecure: input.scheme === "https" && Boolean(input.insecure),
            path: input.path,
            websocket: Boolean(input.websocket),
          },
        });
        await tx.auditEvent.create({
          data: {
            actorId: userId,
            action: "app_route.probe",
            targetType: "gateway_probe",
            targetId: probe.id,
            outcome: "success",
            detail: { scheme: input.scheme, host: input.host, port: input.port },
          },
        });
        return { id: probe.id };
      });
      if ("limited" in outcome) {
        c.header("Retry-After", String(outcome.limited));
        return c.json({ error: "rate_limited" as const, retryAfter: outcome.limited }, 429);
      }
      return c.json({ id: outcome.id }, 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/probe/{id}",
      description: "A probe's results; only the person who queued it, or an administrator.",
      request: { params: probeIdParam },
      responses: {
        200: json(probeSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await helpers.manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const probe = await db.gatewayProbe.findUnique({
        where: { id },
        include: { results: { orderBy: { agentId: "asc" } } },
      });
      // Someone else's probe answers exactly like a missing one.
      if (!probe || (probe.userId !== result.auth.user.id && !hasAdminRole(result.auth)))
        return c.json({ error: "not_found" }, 404);
      const now = Date.now();
      const online = await db.gatewayAgentReport.findMany({
        where: { lastSeenAt: { gt: new Date(now - AGENT_ONLINE_MS) } },
        select: { agentId: true },
      });
      const status = probeStatus(
        probe.createdAt.getTime(),
        probe.results.map((row) => row.agentId),
        online.map((row) => row.agentId),
        now,
      );
      return c.json(
        {
          id: probe.id,
          status,
          target: {
            scheme: probe.scheme as "http" | "https",
            host: probe.host,
            port: probe.port,
            insecure: probe.insecure,
            path: probe.path,
            websocket: probe.websocket,
          },
          results:
            status === "expired"
              ? []
              : probe.results.map((row) => ({
                  gatewayId: row.agentId,
                  // Agents have no separate display name; the pod/agent id is what admins see.
                  gatewayName: row.agentId,
                  tcp: row.tcp as "ok",
                  http: row.httpStatus === null ? null : { status: row.httpStatus },
                  tls: row.tls as "ok" | "invalid" | null,
                  websocket: row.websocket as "ok" | "rejected" | "not_tested" | null,
                  latencyMs: row.latencyMs,
                })),
        },
        200,
      );
    },
  );

  /** One agent's fixed-code answer; the first answer per agent wins. */
  app.post("/api/v1/gateway-agent/probe-results", async (c) => {
    if (!helpers.agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    const parsed = probeReportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const report = parsed.data;
    const probe = await db.gatewayProbe.findFirst({
      where: { id: report.probeId, createdAt: { gt: new Date(Date.now() - PROBE_RESULT_MS) } },
      select: { id: true },
    });
    if (!probe) return c.json({ error: "not_found" }, 404);
    try {
      await db.gatewayProbeResult.create({
        data: {
          probeId: probe.id,
          agentId: report.agentId,
          tcp: report.tcp,
          httpStatus: report.http?.status ?? null,
          tls: report.tls,
          websocket: report.websocket,
          latencyMs: report.latencyMs,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))
        throw error;
    }
    return c.json({ ok: true }, 200);
  });
}
