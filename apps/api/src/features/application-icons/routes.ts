import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { LIMITS } from "../../lib/api-policy.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { directoryWhere } from "../directory/access.ts";
import { canUseLabServices, requireAppAccess } from "../admin/app-access.ts";
import { linkVisible } from "../application-links/links.ts";
import { createIconStorage, IconError, processIcon } from "./storage.ts";
import { PresetError, renderPreset } from "./preset.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

const iconUploads = LIMITS.iconUpload;
const allIconUploads = LIMITS.iconUploadAll;

const params = z.object({ id: z.uuid() });
const linkParams = z.object({ id: z.uuid(), linkId: z.uuid() });
const versionHeaders = z.object({
  "if-match": z
    .union([z.uuid(), z.literal("none")])
    .describe("The current icon id, or `none` when there is no icon yet (compare-and-swap)."),
});
const iconSaved = z
  .object({ ok: z.literal(true), iconId: z.uuid() })
  .openapi("ApplicationIconSaved");
export const iconPresetInputSchema = z
  .object({
    icon: z
      .string()
      .regex(/^[A-Z][A-Za-z0-9]{0,95}Icon$/)
      .describe("A Lucide icon by its export name, e.g. `HouseIcon`."),
    color: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .describe(
        "The tile's background as #RRGGBB. The glyph colour is derived from it: a dark shade of the same hue on light colours, a light tint otherwise, at least 4.5:1.",
      ),
  })
  .strict()
  .openapi("ApplicationIconPreset");
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
/** A link's preset may leave out the background: the glyph then sits on the chip itself. */
export const linkIconPresetInputSchema = z
  .object({
    icon: iconPresetInputSchema.shape.icon,
    color: hex
      .nullable()
      .describe(
        "The tile's background as #RRGGBB, or null for none: the glyph is then drawn on the link's chip.",
      ),
    glyphColor: hex
      .nullable()
      .optional()
      .describe(
        "Without a background only: the glyph's #RRGGBB colour. Null or absent follows the chip's text colour (light and dark).",
      ),
  })
  .strict()
  .refine((input) => input.color === null || !input.glyphColor, {
    path: ["glyphColor"],
    message: "With a background the glyph colour is derived from it",
  })
  .openapi("LinkIconPreset");
/** Upload body types: the image's own type or a plain byte stream; the bytes decide either way. */
const UPLOAD_TYPES = ["application/octet-stream", "image/png", "image/jpeg", "image/webp"] as const;
const binary = { schema: z.string().openapi({ format: "binary" }) };
const binaryBody = {
  required: true,
  content: Object.fromEntries(UPLOAD_TYPES.map((type) => [type, binary])) as Record<
    (typeof UPLOAD_TYPES)[number],
    typeof binary
  >,
} as const;
const uploadType = (header: string | undefined) =>
  (UPLOAD_TYPES as readonly string[]).includes(header?.split(";")[0]?.trim().toLowerCase() ?? "");
const imageResponse = {
  description: "Private processed icon (128 × 128 WebP)",
  content: { "image/webp": { schema: z.string().openapi({ format: "binary" }) } },
} as const;
const saveResponses = {
  200: json(iconSaved),
  400: json(errorSchema),
  401: json(errorSchema),
  403: json(errorSchema),
  404: json(errorSchema),
  409: json(errorSchema),
  413: json(errorSchema),
  415: json(errorSchema),
  429: json(errorSchema),
  503: json(errorSchema),
} as const;
const removeResponses = {
  200: json(okSchema),
  400: json(errorSchema),
  401: json(errorSchema),
  403: json(errorSchema),
  404: json(errorSchema),
  409: json(errorSchema),
} as const;

type Tx = Prisma.TransactionClient;
/** Whose icon: the app's own, or one of its extra links'. */
type Target = { applicationId: string; linkId?: string };
type Source =
  | { kind: "upload"; bytes: () => Promise<ArrayBuffer> }
  | { kind: "preset"; icon: string; color: string | null; glyphColor?: string | null | undefined };

const hasCurrent = (db: RouteContext["db"], target: Target, iconId: string | null) =>
  target.linkId
    ? db.applicationLink.count({
        where: { id: target.linkId, applicationId: target.applicationId, iconId },
      })
    : db.application.count({ where: { id: target.applicationId, iconId } });

async function swap(tx: Tx, target: Target, from: string | null, to: string | null) {
  const result = target.linkId
    ? await tx.applicationLink.updateMany({
        where: { id: target.linkId, applicationId: target.applicationId, iconId: from },
        data: { iconId: to },
      })
    : await tx.application.updateMany({
        where: { id: target.applicationId, iconId: from },
        data: { iconId: to },
      });
  return result.count === 1;
}

const auditIcon = (tx: Tx, actorId: string, target: Target, change: "update" | "remove") =>
  tx.auditEvent.create({
    data: {
      actorId,
      action: target.linkId ? `application.link.icon.${change}` : `application.icon.${change}`,
      targetType: "application",
      targetId: target.applicationId,
      outcome: "success",
      ...(target.linkId ? { detail: { linkId: target.linkId } } : {}),
    },
  });

function sendIcon(bytes: Uint8Array) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline; filename=icon.webp",
    },
  });
}

/**
 * Private reads, writes by the app's managers, immutable objects and compare-and-swap
 * replacement, for an app's icon and for each of its extra links' icons. An icon is an uploaded
 * image or a preset from 圖示庫 (a Lucide glyph on a colour), rendered here to the same
 * stored image, so showing one needs nothing else.
 */
export function registerIconRoutes(
  context: RouteContext,
  storage = createIconStorage(context.config),
) {
  const { app, db, config, authenticateRequest } = context;
  // ponytail: one decoder per API process; DB budgets coordinate all instances. Isolate decoding if demand grows.
  let uploading = false;

  /** Who may see the app: in their directory, or managed by them (unlisted drafts too). */
  async function visibleApp(
    auth: NonNullable<Awaited<ReturnType<typeof authenticateRequest>>>,
    id: string,
  ) {
    if (
      hasAdminRole(auth) ||
      (canUseLabServices(auth) && (await requireAppAccess(db, config, auth, id)))
    )
      return true;
    return (await db.application.count({
      where: { id, ...(await directoryWhere(db, auth.user, auth.roles)) },
    }))
      ? ("directory" as const)
      : false;
  }

  async function read(c: Context, iconId: string | null | undefined, applicationId: string) {
    if (!iconId) return c.json({ error: "not_found" }, 404);
    if (!storage) return c.json({ error: "icon_storage_unavailable" }, 503);
    try {
      const bytes = await storage.read({ id: iconId, applicationId });
      if (!bytes) return c.json({ error: "not_found" }, 404);
      return sendIcon(bytes);
    } catch {
      return c.json({ error: "icon_storage_unavailable" }, 503);
    }
  }

  /** Authorizes a manager of the app; null when they may go on. */
  async function managerError(c: Context, target: Target) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) };
    if (!canUseLabServices(auth)) return { response: c.json({ error: "forbidden" }, 403) };
    if (!(await requireAppAccess(db, config, auth, target.applicationId)))
      return { response: c.json({ error: "not_found" }, 404) };
    if (
      target.linkId &&
      !(await db.applicationLink.count({
        where: { id: target.linkId, applicationId: target.applicationId },
      }))
    )
      return { response: c.json({ error: "not_found" }, 404) };
    return { auth };
  }

  async function save(c: Context, target: Target, expected: string, source: Source) {
    const access = await managerError(c, target);
    if (!access.auth) return access.response;
    const { auth } = access;
    if (!storage) return c.json({ error: "icon_storage_unavailable" }, 503);
    if (source.kind === "upload" && !uploadType(c.req.header("content-type")))
      return c.json({ error: "unsupported_icon" }, 415);
    const iconId = expected === "none" ? null : expected;
    if (!(await hasCurrent(db, target, iconId)))
      return c.json({ error: "icon_version_conflict" }, 409);
    if (uploading) {
      c.header("Retry-After", "1");
      return c.json({ error: "rate_limited" }, 429);
    }
    uploading = true;
    try {
      // Image processing is costly: a budget per person, then one for everyone.
      const allowed =
        !(await overLimit(db, iconUploads, auth.user.id)) &&
        !(await overLimit(db, allIconUploads, "all"));
      if (!allowed) {
        c.header("Retry-After", "60");
        return c.json({ error: "rate_limited" }, 429);
      }
      const preset =
        source.kind === "preset"
          ? await renderPreset(source.icon, source.color, source.glyphColor ?? null)
          : null;
      const body = await processIcon(
        source.kind === "upload" ? Buffer.from(await source.bytes()) : preset!.png,
      );
      const object = await db.applicationIconObject.create({
        data: {
          id: randomUUID(),
          applicationId: target.applicationId,
          presetIcon: preset?.icon ?? null,
          presetColor: preset?.color ?? null,
          presetGlyphColor: preset?.glyphColor ?? null,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      try {
        await storage.put(object, body);
        const updated = await db.$transaction(async (tx) => {
          if (!(await swap(tx, target, iconId, object.id))) return false;
          await tx.applicationIconObject.update({
            where: { id: object.id },
            data: { expiresAt: null },
          });
          if (iconId)
            await tx.$executeRaw`UPDATE "ApplicationIconObject" SET "expiresAt" = NOW() WHERE "id" = ${iconId}`;
          await auditIcon(tx, auth.user.id, target, "update");
          return true;
        });
        if (!updated) return c.json({ error: "icon_version_conflict" }, 409);
        return c.json({ ok: true as const, iconId: object.id }, 200);
      } catch {
        return c.json({ error: "icon_storage_unavailable" }, 503);
      }
      // On any interrupted/failed upload, its recorded object expires in 24 hours; cleanup retries after restart.
    } catch (error) {
      if (error instanceof PresetError) return c.json({ error: error.code }, 400);
      if (error instanceof IconError)
        return c.json({ error: error.code }, error.code === "icon_too_large" ? 413 : 400);
      return c.json({ error: "icon_storage_unavailable" }, 503);
    } finally {
      uploading = false;
    }
  }

  async function remove(c: Context, target: Target, expected: string) {
    const access = await managerError(c, target);
    if (!access.auth) return access.response;
    const { auth } = access;
    if (expected === "none") return c.json({ error: "icon_version_conflict" }, 409);
    const done = await db.$transaction(async (tx) => {
      if (!(await swap(tx, target, expected, null))) return false;
      await tx.$executeRaw`UPDATE "ApplicationIconObject" SET "expiresAt" = NOW() WHERE "id" = ${expected}`;
      await auditIcon(tx, auth.user.id, target, "remove");
      return true;
    });
    return done
      ? c.json({ ok: true as const }, 200)
      : c.json({ error: "icon_version_conflict" }, 409);
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/{id}/icon",
      description:
        "The app's icon, to whoever sees the app in 我的應用 or manages it. Never cached by shared caches.",
      request: { params },
      responses: {
        200: imageResponse,
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const id = c.req.valid("param").id;
      if (!(await visibleApp(auth, id))) return c.json({ error: "not_found" }, 404);
      const record = await db.application.findUnique({ where: { id }, select: { iconId: true } });
      return read(c, record?.iconId, id);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/{id}/links/{linkId}/icon",
      description:
        "An extra link's icon, to whoever sees that link in 我的應用 (a link limited to some roles only to them) or manages the app.",
      request: { params: linkParams },
      responses: {
        200: imageResponse,
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id, linkId } = c.req.valid("param");
      const visible = await visibleApp(auth, id);
      if (!visible) return c.json({ error: "not_found" }, 404);
      const link = await db.applicationLink.findFirst({
        where: { id: linkId, applicationId: id },
        select: { iconId: true, roles: { select: { role: { select: { key: true } } } } },
      });
      if (!link) return c.json({ error: "not_found" }, 404);
      // Seen through the directory: the link's own roles apply too. Managers see every link.
      if (
        visible === "directory" &&
        !linkVisible(
          link.roles.map((row) => row.role.key),
          auth.roles,
        )
      )
        return c.json({ error: "not_found" }, 404);
      return read(c, link.iconId, id);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/icon",
      description:
        "Upload the app's icon: PNG, JPEG or WebP up to 2 MiB, stored as a 128 × 128 WebP. An opaque, roughly square image fills the tile; others keep a margin.",
      request: { params, headers: versionHeaders, body: binaryBody },
      responses: saveResponses,
    }),
    async (c) =>
      save(c, { applicationId: c.req.valid("param").id }, c.req.valid("header")["if-match"], {
        kind: "upload",
        bytes: () => c.req.arrayBuffer(),
      }),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/icon/preset",
      description:
        "Set the app's icon from 圖示庫: a Lucide glyph centred on a full tile of the chosen colour. Unknown icon names give `unknown_icon`. Shares the upload budget.",
      request: { params, headers: versionHeaders, body: json(iconPresetInputSchema) },
      responses: saveResponses,
    }),
    async (c) =>
      save(c, { applicationId: c.req.valid("param").id }, c.req.valid("header")["if-match"], {
        kind: "preset",
        ...c.req.valid("json"),
      }),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/icon/remove",
      description: "Remove the app's icon; 我的應用 shows its monogram again.",
      request: { params, headers: versionHeaders },
      responses: removeResponses,
    }),
    async (c) =>
      remove(c, { applicationId: c.req.valid("param").id }, c.req.valid("header")["if-match"]),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/links/{linkId}/icon",
      description:
        "Upload an extra link's icon, with the same formats and limits as an app icon. It shows before the link's label in 我的應用.",
      request: { params: linkParams, headers: versionHeaders, body: binaryBody },
      responses: saveResponses,
    }),
    async (c) => {
      const { id, linkId } = c.req.valid("param");
      return save(c, { applicationId: id, linkId }, c.req.valid("header")["if-match"], {
        kind: "upload",
        bytes: () => c.req.arrayBuffer(),
      });
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/links/{linkId}/icon/preset",
      description:
        "Set an extra link's icon from 圖示庫. Unlike an app icon the background may be null: the glyph is then drawn on the link's chip in the chip's text colour or `glyphColor` (the stored image is the glyph on transparency, for clients that only show images).",
      request: {
        params: linkParams,
        headers: versionHeaders,
        body: json(linkIconPresetInputSchema),
      },
      responses: saveResponses,
    }),
    async (c) => {
      const { id, linkId } = c.req.valid("param");
      return save(c, { applicationId: id, linkId }, c.req.valid("header")["if-match"], {
        kind: "preset",
        ...c.req.valid("json"),
      });
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/links/{linkId}/icon/remove",
      description: "Remove an extra link's icon.",
      request: { params: linkParams, headers: versionHeaders },
      responses: removeResponses,
    }),
    async (c) => {
      const { id, linkId } = c.req.valid("param");
      return remove(c, { applicationId: id, linkId }, c.req.valid("header")["if-match"]);
    },
  );
}
