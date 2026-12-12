import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { canUseLabServices } from "../admin/app-access.ts";
import { prometheusClient, PrometheusUnavailable } from "./prometheus.ts";
import {
  readOverview,
  readDetail,
  PHASES,
  RANGE_KEYS,
  type Overview,
  type ServiceDetail,
} from "./monitoring.ts";
import { readIncidents, type IncidentLog } from "./incidents.ts";
import { readMemberStatus } from "./viewer.ts";
import { probeId } from "./targets.ts";

const CACHE_MS = 30_000;
const FAILURE_CACHE_MS = 10_000;

/** One shared answer per key for a short time; concurrent readers wait on the same request. */
export function shortCache<T>(now: () => number = Date.now) {
  const entries = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && hit.until > time) return hit.value;
    for (const [entryKey, entry] of entries) if (entry.until <= time) entries.delete(entryKey);
    if (entries.size >= 200) entries.clear();
    const value = load();
    const entry = { until: time + CACHE_MS, value };
    entries.set(key, entry);
    value.catch(() => {
      entry.until = Math.min(entry.until, now() + FAILURE_CACHE_MS);
    });
    return value;
  };
}

const targetSchema = { id: z.string(), name: z.string() };
const ratio = z.number().min(0).max(1).nullable();
const slotsOf = (item: z.ZodType, description: string) =>
  z.array(item).openapi({ description: `${description}, oldest first; null where no data` });
const summaryFields = {
  ...targetSchema,
  state: z.enum(["up", "down", "unknown"]),
  uptime: z.object({ day: ratio, week: ratio, month: ratio }),
  latencyMs: z.number().int().nullable().openapi({
    description: "Server response time (blackbox processing + transfer phases), latest probe",
  }),
  latencyP95Ms: z.number().int().nullable().openapi({
    description: "95th percentile of the server response time over 24 hours",
  }),
  totalMs: z.number().int().nullable().openapi({
    description: "Whole probe time of the latest probe, including DNS and a new TCP/TLS connection",
  }),
  certExpiresAt: z.iso.datetime().nullable(),
  history: slotsOf(ratio, "Share of successful probes per history slot"),
  latencyTrend: slotsOf(z.number().int().nullable(), "Average response time (ms) per trend slot"),
};
const serviceSummarySchema = z.object(summaryFields).openapi("ServiceSummary");

const monitoringSchema = z
  .union([
    z.object({ configured: z.literal(false) }),
    z.object({
      configured: z.literal(true),
      view: z.literal("member"),
      services: z.array(z.object({ name: z.string(), state: summaryFields.state })),
    }),
    z.object({
      configured: z.literal(true),
      view: z.literal("admin"),
      checkedAt: z.iso.datetime(),
      historyEnd: z.iso.datetime(),
      historyStepSeconds: z.number().int(),
      trendStepSeconds: z.number().int(),
      services: z.array(serviceSummarySchema),
    }),
  ])
  .openapi("ServiceMonitoring");
const incidentFields = {
  start: z.iso.datetime(),
  end: z.iso.datetime().nullable().openapi({ description: "null while ongoing" }),
  seconds: z.number().int(),
};
const rangeSchema = z.enum(RANGE_KEYS);
const serviceDetailSchema = z
  .object({
    ...summaryFields,
    checkedAt: z.iso.datetime(),
    range: rangeSchema,
    stepSeconds: z.number().int(),
    latency: z.object({
      p50: slotsOf(z.number().int().nullable(), "Median server response time (ms) per slot"),
      p95: slotsOf(
        z.number().int().nullable(),
        "95th percentile server response time (ms) per slot",
      ),
    }),
    total: z.object({
      p50: slotsOf(z.number().int().nullable(), "Median whole probe time (ms) per slot"),
      p95: slotsOf(z.number().int().nullable(), "95th percentile whole probe time (ms) per slot"),
    }),
    phasesMs: z
      .object(
        Object.fromEntries(PHASES.map((phase) => [phase, z.number().int().nullable()])) as Record<
          (typeof PHASES)[number],
          z.ZodNullable<z.ZodNumber>
        >,
      )
      .openapi({ description: "Average time (ms) of each request phase over the range" }),
    availability: slotsOf(ratio, "Share of successful probes per slot"),
    incidents: z.array(z.object(incidentFields)),
    incidentStepSeconds: z.number().int(),
    lastChangeAt: z.iso.datetime().nullable(),
  })
  .openapi("ServiceDetail");
const incidentLogSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    since: z.iso.datetime(),
    stepSeconds: z.number().int(),
    incidents: z.array(
      z.object({ ...incidentFields, serviceId: z.string(), serviceName: z.string() }),
    ),
    truncated: z.boolean(),
  })
  .openapi("IncidentLog");
export function registerServiceStatusRoutes({ app, config, authenticateRequest }: RouteContext) {
  const settings = config.KEYWAY_MONITORING_JSON;
  const client = settings && prometheusClient(settings.url);
  const targets = settings?.targets ?? [];
  const overview = shortCache<Overview>();
  const details = shortCache<ServiceDetail>();
  const events = shortCache<IncidentLog>();
  const members = shortCache<Awaited<ReturnType<typeof readMemberStatus>>>();
  const errors = { 401: json(errorSchema), 403: json(errorSchema), 503: json(errorSchema) };
  const unavailable = { error: "monitoring_unavailable" };
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/monitoring",
      responses: { 200: json(monitoringSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      c.header("Cache-Control", "private, no-store");
      if (!client) return c.json({ configured: false as const }, 200);
      try {
        if (!hasAdminRole(auth)) {
          const services = await members("current", () => readMemberStatus(client, targets));
          return c.json({ configured: true as const, view: "member" as const, services }, 200);
        }
        const data = await overview("all", () => readOverview(client, targets));
        return c.json({ configured: true as const, view: "admin" as const, ...data }, 200);
      } catch (error) {
        if (error instanceof PrometheusUnavailable) return c.json(unavailable, 503);
        throw error;
      }
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/incidents",
      responses: { 200: json(incidentLogSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      c.header("Cache-Control", "private, no-store");
      if (!client) return c.json(unavailable, 503);
      try {
        return c.json(await events("all", () => readIncidents(client, targets)), 200);
      } catch (error) {
        if (error instanceof PrometheusUnavailable) return c.json(unavailable, 503);
        throw error;
      }
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/monitoring/{id}",
      request: {
        params: z.object({ id: probeId }),
        query: z.object({ range: rangeSchema.optional() }),
      },
      responses: {
        200: json(serviceDetailSchema),
        400: json(errorSchema),
        404: json(errorSchema),
        ...errors,
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      c.header("Cache-Control", "private, no-store");
      const { id } = c.req.valid("param");
      const range = c.req.valid("query").range ?? "24h";
      if (!client || !targets.some((t) => t.id === id)) return c.json({ error: "not_found" }, 404);
      try {
        const data = await overview("all", () => readOverview(client, targets));
        const summary = data.services.find((service) => service.id === id);
        if (!summary) return c.json({ error: "not_found" }, 404);
        const detail = await details(id + ":" + range, () =>
          readDetail(client, summary, range, () =>
            events("all", () => readIncidents(client, targets)),
          ),
        );
        return c.json(detail, 200);
      } catch (error) {
        if (error instanceof PrometheusUnavailable) return c.json(unavailable, 503);
        throw error;
      }
    },
  );
}
