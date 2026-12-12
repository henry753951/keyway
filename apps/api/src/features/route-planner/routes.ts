import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Db } from "../../lib/db.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";

const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const suffixPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const reservedLabels = new Set([
  "admin",
  "api",
  "auth",
  "id",
  "identity",
  "login",
  "portal",
  "sso",
  "www",
]);

const draftInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    hostnameLabel: z.string().trim().toLowerCase().regex(labelPattern),
    suffix: z.string().trim().toLowerCase().max(253),
    upstreamKey: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9-]{1,63}$/),
  })
  .strict()
  .openapi("ProxyRouteDraftInput");
const updateInputSchema = draftInputSchema
  .extend({ expectedRevision: z.number().int().positive() })
  .strict()
  .openapi("UpdateProxyRouteDraft");
const previewInputSchema = draftInputSchema
  .extend({ id: z.uuid().optional() })
  .strict()
  .openapi("PreviewProxyRouteDraft");
const idSchema = z.object({ id: z.uuid() });
const draftSchema = draftInputSchema
  .extend({
    id: z.uuid(),
    revision: z.number().int().positive(),
    hostname: z.string(),
    state: z.literal("DRAFT_NOT_PUBLISHED"),
    upstreamOrigin: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("ProxyRouteDraft");
const optionsSchema = z
  .object({
    suffixes: z.array(z.string()),
    upstreams: z.array(z.object({ key: z.string(), origin: z.string() })),
    configured: z.boolean(),
  })
  .openapi("ProxyRoutePlannerOptions");
const previewSchema = z
  .object({
    baseline: z.enum(["EMPTY_DRAFT", "SAVED_DRAFT"]),
    baselineRevision: z.number().int().positive().nullable(),
    changes: z.array(
      z.object({
        field: z.enum(["name", "hostname", "upstream"]),
        from: z.string().nullable(),
        to: z.string(),
      }),
    ),
    targetHostname: z.string(),
    targetUpstreamOrigin: z.string(),
    publishedState: z.literal("NOT_QUERIED"),
    wouldPublish: z.literal(false),
    notChecked: z.array(z.enum(["DNS", "TLS", "TRAEFIK", "UPSTREAM_REACHABILITY"])),
  })
  .openapi("ProxyRouteDraftPreview");

type DraftInput = z.infer<typeof draftInputSchema>;
type RawDraft = DraftInput & {
  id: string;
  upstreamOrigin: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
};
type PlannerConfig = { suffixes: string[]; upstreams: { key: string; origin: string }[] };
type Auth = { user: { id: string }; roles: string[] } | null;

const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

function privateIpv4(hostname: string): boolean {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return false;
  const parts = hostname.split(".").map(Number);
  const [a, b] = parts;
  return (
    parts.every((part) => part >= 0 && part <= 255) &&
    (a === 10 ||
      a === 127 ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 192 && b === 168))
  );
}

/** Local, explicit allowlists only. Missing configuration disables draft creation and preview. */
export function parsePlannerConfig(source: NodeJS.ProcessEnv): PlannerConfig {
  const suffixes = (source.ROUTE_PLANNER_SUFFIXES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (
    new Set(suffixes).size !== suffixes.length ||
    suffixes.some((value) => !suffixPattern.test(value))
  )
    throw new Error("ROUTE_PLANNER_SUFFIXES must contain unique lowercase DNS suffixes");
  let rawUpstreams: unknown = [];
  if (source.ROUTE_PLANNER_UPSTREAMS_JSON) {
    try {
      rawUpstreams = JSON.parse(source.ROUTE_PLANNER_UPSTREAMS_JSON);
    } catch {
      throw new Error("ROUTE_PLANNER_UPSTREAMS_JSON must be valid JSON");
    }
  }
  const parsed = z
    .array(z.object({ key: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/), origin: z.url() }).strict())
    .safeParse(rawUpstreams);
  if (!parsed.success)
    throw new Error("ROUTE_PLANNER_UPSTREAMS_JSON must be an array of key/origin pairs");
  if (new Set(parsed.data.map((item) => item.key)).size !== parsed.data.length)
    throw new Error("ROUTE_PLANNER_UPSTREAMS_JSON contains duplicate keys");
  for (const upstream of parsed.data) {
    const url = new URL(upstream.origin);
    if (
      !(
        ["http:", "https:"].includes(url.protocol) &&
        privateIpv4(url.hostname) &&
        (!url.port || Number(url.port) > 0) &&
        upstream.origin === url.origin &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      )
    )
      throw new Error("Route planner upstreams must be explicit private IPv4 origins");
  }
  return { suffixes, upstreams: parsed.data };
}

export function validateDraft(
  input: DraftInput,
  config: PlannerConfig,
  publicOrigin: string,
): string | null {
  if (
    reservedLabels.has(input.hostnameLabel) ||
    `${input.hostnameLabel}.${input.suffix}` === new URL(publicOrigin).hostname
  )
    return "reserved_hostname";
  if (
    !config.suffixes.includes(input.suffix) ||
    `${input.hostnameLabel}.${input.suffix}`.length > 253
  )
    return "suffix_not_approved";
  if (!config.upstreams.some((item) => item.key === input.upstreamKey))
    return "upstream_not_approved";
  return null;
}

function hostname(input: DraftInput): string {
  return `${input.hostnameLabel}.${input.suffix}`;
}

export function semanticPreview(
  input: DraftInput,
  baseline: RawDraft | null,
  config: PlannerConfig,
) {
  const upstream = config.upstreams.find((item) => item.key === input.upstreamKey);
  if (!upstream) throw new Error("Upstream must be validated before preview");
  const changes: { field: "name" | "hostname" | "upstream"; from: string | null; to: string }[] =
    [];
  const values = [
    { field: "name" as const, from: baseline?.name ?? null, to: input.name },
    { field: "hostname" as const, from: baseline ? hostname(baseline) : null, to: hostname(input) },
    {
      field: "upstream" as const,
      from: baseline?.upstreamOrigin ?? null,
      to: upstream.origin,
    },
  ];
  for (const value of values) if (value.from !== value.to) changes.push(value);
  return {
    baseline: baseline ? ("SAVED_DRAFT" as const) : ("EMPTY_DRAFT" as const),
    baselineRevision: baseline?.revision ?? null,
    changes,
    targetHostname: hostname(input),
    targetUpstreamOrigin: upstream.origin,
    publishedState: "NOT_QUERIED" as const,
    wouldPublish: false as const,
    notChecked: ["DNS", "TLS", "TRAEFIK", "UPSTREAM_REACHABILITY"] as (
      | "DNS"
      | "TLS"
      | "TRAEFIK"
      | "UPSTREAM_REACHABILITY"
    )[],
  };
}

function response(row: RawDraft) {
  return {
    ...row,
    hostname: hostname(row),
    state: "DRAFT_NOT_PUBLISHED" as const,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function uniqueCode(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "23505" || error.code === "P2002")
  );
}

function uniqueViolation(error: unknown): boolean {
  return (
    uniqueCode(error) ||
    (typeof error === "object" && error !== null && "cause" in error && uniqueCode(error.cause))
  );
}

export function registerRoutePlanner(
  app: OpenAPIHono,
  db: Db,
  publicOrigin: string,
  authenticateRequest: (c: Context) => Promise<Auth>,
  source: NodeJS.ProcessEnv = process.env,
): void {
  const config = parsePlannerConfig(source);
  async function authorized(
    c: Context,
  ): Promise<{ actorId: string } | "unauthorized" | "forbidden"> {
    const auth = await authenticateRequest(c);
    if (!auth) return "unauthorized";
    if (!hasAdminRole(auth)) return "forbidden";
    return { actorId: auth.user.id };
  }
  const authError = (status: "unauthorized" | "forbidden") =>
    status === "unauthorized" ? (401 as const) : (403 as const);
  async function find(id: string): Promise<RawDraft | null> {
    const rows = await db.$queryRaw<
      RawDraft[]
    >`SELECT * FROM "ProxyRouteDraft" WHERE "id" = ${id}::uuid`;
    return rows[0] ?? null;
  }
  async function conflicts(input: DraftInput, exceptId?: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "ProxyRouteDraft"
      WHERE "hostnameLabel" = ${input.hostnameLabel} AND "suffix" = ${input.suffix}
      AND (${exceptId ?? null}::uuid IS NULL OR "id" <> ${exceptId ?? null}::uuid) LIMIT 1`;
    return rows.length > 0;
  }
  function validate(input: DraftInput): string | null {
    if (!config.suffixes.length || !config.upstreams.length) return "planner_not_configured";
    return validateDraft(input, config, publicOrigin);
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/route-drafts/options",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (typeof auth === "string") return c.json({ error: auth }, authError(auth));
      return c.json(
        { ...config, configured: config.suffixes.length > 0 && config.upstreams.length > 0 },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/route-drafts",
      responses: {
        200: json(z.array(draftSchema)),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (typeof auth === "string") return c.json({ error: auth }, authError(auth));
      const rows = await db.$queryRaw<
        RawDraft[]
      >`SELECT * FROM "ProxyRouteDraft" ORDER BY "updatedAt" DESC`;
      return c.json(rows.map(response), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/route-drafts/preview",
      request: { body: json(previewInputSchema) },
      responses: {
        200: json(previewSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (typeof auth === "string") return c.json({ error: auth }, authError(auth));
      const { id, ...input } = c.req.valid("json");
      const issue = validate(input);
      if (issue) return c.json({ error: issue }, 400);
      const baseline = id ? await find(id) : null;
      if (id && !baseline) return c.json({ error: "not_found" }, 404);
      if (await conflicts(input, id)) return c.json({ error: "hostname_exists" }, 409);
      return c.json(semanticPreview(input, baseline, config), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/route-drafts",
      request: { body: json(draftInputSchema) },
      responses: {
        201: json(draftSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (typeof auth === "string") return c.json({ error: auth }, authError(auth));
      const input = c.req.valid("json");
      const issue = validate(input);
      if (issue) return c.json({ error: issue }, 400);
      if (await conflicts(input)) return c.json({ error: "hostname_exists" }, 409);
      const upstreamOrigin = config.upstreams.find(
        (item) => item.key === input.upstreamKey,
      )?.origin;
      if (!upstreamOrigin) return c.json({ error: "upstream_not_approved" }, 400);
      try {
        const row = await db.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<
            RawDraft[]
          >`INSERT INTO "ProxyRouteDraft" ("id", "name", "hostnameLabel", "suffix", "upstreamKey", "upstreamOrigin", "updatedAt")
          VALUES (${crypto.randomUUID()}::uuid, ${input.name}, ${input.hostnameLabel}, ${input.suffix}, ${input.upstreamKey}, ${upstreamOrigin}, NOW()) RETURNING *`;
          const created = rows[0];
          if (!created) throw new Error("Draft insert returned no row");
          await tx.auditEvent.create({
            data: {
              actorId: auth.actorId,
              action: "proxy_route_draft.create",
              targetType: "proxy_route_draft",
              targetId: created.id,
              outcome: "success",
            },
          });
          return created;
        });
        return c.json(response(row), 201);
      } catch (error) {
        if (uniqueViolation(error)) return c.json({ error: "hostname_exists" }, 409);
        throw error;
      }
    },
  );
  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/route-drafts/{id}",
      request: { params: idSchema, body: json(updateInputSchema) },
      responses: {
        200: json(draftSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authorized(c);
      if (typeof auth === "string") return c.json({ error: auth }, authError(auth));
      const id = c.req.valid("param").id;
      const { expectedRevision, ...input } = c.req.valid("json");
      const issue = validate(input);
      if (issue) return c.json({ error: issue }, 400);
      if (await conflicts(input, id)) return c.json({ error: "hostname_exists" }, 409);
      const upstreamOrigin = config.upstreams.find(
        (item) => item.key === input.upstreamKey,
      )?.origin;
      if (!upstreamOrigin) return c.json({ error: "upstream_not_approved" }, 400);
      try {
        const row = await db.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<RawDraft[]>`UPDATE "ProxyRouteDraft" SET
          "name" = ${input.name}, "hostnameLabel" = ${input.hostnameLabel}, "suffix" = ${input.suffix},
          "upstreamKey" = ${input.upstreamKey}, "upstreamOrigin" = ${upstreamOrigin}, "revision" = "revision" + 1, "updatedAt" = NOW()
          WHERE "id" = ${id}::uuid AND "revision" = ${expectedRevision} RETURNING *`;
          const updated = rows[0];
          if (updated)
            await tx.auditEvent.create({
              data: {
                actorId: auth.actorId,
                action: "proxy_route_draft.update",
                targetType: "proxy_route_draft",
                targetId: updated.id,
                outcome: "success",
              },
            });
          return updated;
        });
        if (row) return c.json(response(row), 200);
        if (await find(id)) return c.json({ error: "draft_revision_conflict" }, 409);
        return c.json({ error: "not_found" }, 404);
      } catch (error) {
        if (uniqueViolation(error)) return c.json({ error: "hostname_exists" }, 409);
        throw error;
      }
    },
  );
}
