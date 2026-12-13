import { z } from "@hono/zod-openapi";
import { announcementCategories } from "./categories.ts";

/** The 公告 endpoints' HTTP contract: request and response schemas only. */

/** The OpenAPI tag on every 公告 route (the only tagged routes for now). */
export const announcementTags = ["公告"];

/** A 20,000-character body in CJK is about 60 KB of UTF-8; posting and editing take up to 64 KB. */
export const ANNOUNCEMENT_BODY_LIMIT = 65_536;
export const ANNOUNCEMENT_PATH = /^\/api\/v1\/announcements(?:\/[^/]+)?$/;

/** People and roles one announcement may name. */
export const audienceLimits = { roles: 30, people: 300 } as const;

const category = z.enum(announcementCategories);
const person = z.object({ id: z.uuid(), username: z.string(), displayName: z.string() });
const window = z.object({ start: z.iso.datetime(), end: z.iso.datetime() });

const summarySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    /** One plain paragraph of the body. */
    excerpt: z.string(),
    category: category.nullable(),
    pinned: z.boolean(),
    maintenance: window.nullable(),
    expiresAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
    /** Null once the author's account was removed. */
    author: person.nullable(),
    mine: z.boolean(),
    read: z.boolean(),
  })
  .openapi("AnnouncementSummary");
export const listSchema = z
  .object({ items: z.array(summarySchema), unread: z.number().int() })
  .openapi("AnnouncementList");
export const detailSchema = summarySchema
  .extend({
    /** Markdown subset; render as text, never as HTML. */
    body: z.string(),
    expired: z.boolean(),
    audience: z.object({
      all: z.boolean(),
      roles: z.array(z.object({ id: z.uuid(), name: z.string() })),
      people: z.array(person),
    }),
    /** Inbox always; push when the poster asked for it. */
    delivery: z.object({
      push: z.boolean(),
      recipients: z.number().int(),
      forceEmail: z.boolean().optional(),
      email: z
        .object({
          pending: z.number().int(),
          sent: z.number().int(),
          failed: z.number().int(),
          skipped: z.number().int(),
          unknown: z.number().int(),
        })
        .optional(),
    }),
    can: z.object({ edit: z.boolean(), delete: z.boolean() }),
  })
  .openapi("Announcement");
export const audienceSchema = z
  .object({
    all: z.boolean(),
    roleIds: z.array(z.uuid()).max(audienceLimits.roles),
    userIds: z.array(z.uuid()).max(audienceLimits.people),
  })
  .strict()
  .openapi("AnnouncementAudience");

const title = z.string().trim().min(1).max(120);
const body = z.string().trim().min(1).max(20_000);
const maintenance = window
  .refine((value) => Date.parse(value.end) > Date.parse(value.start), {
    message: "end must be after start",
  })
  .nullable();
const expiresAt = z.iso.datetime().nullable();

export const createSchema = z
  .object({
    title,
    body,
    category: category.nullable().default(null),
    pinned: z.boolean().default(false),
    maintenance: maintenance.default(null),
    expiresAt: expiresAt.default(null),
    audience: audienceSchema,
    /** Web Push to the audience (each recipient's 公告 switch still applies). */
    push: z.boolean().default(true),
    forceEmail: z.boolean().optional(),
  })
  .strict()
  .openapi("CreateAnnouncement");
export const updateSchema = z
  .object({
    title: title.optional(),
    body: body.optional(),
    category: category.nullable().optional(),
    pinned: z.boolean().optional(),
    maintenance: maintenance.optional(),
    expiresAt: expiresAt.optional(),
  })
  .strict()
  .openapi("UpdateAnnouncement");
export const createdSchema = z
  .object({ id: z.uuid(), recipients: z.number().int() })
  .openapi("AnnouncementCreated");
export const rateLimitedSchema = z
  .object({
    error: z.literal("rate_limited"),
    /** Which limit: this poster's hour or day, or the whole site's day. */
    scope: z.enum(["hour", "day", "site"]),
    limit: z.number().int(),
    /** When posting is possible again; the Retry-After header says the same in seconds. */
    retryAt: z.iso.datetime(),
  })
  .openapi("AnnouncementRateLimited");
export const reachBody = z.object({ audience: audienceSchema }).strict();
export const reachSchema = z
  .object({
    /** People it would reach (the poster left out). */
    recipients: z.number().int(),
    /** Of them, with 公告 push turned off. */
    pushOff: z.number().int(),
    emailRecipients: z.number().int().optional(),
  })
  .openapi("AnnouncementReach");
export const optionsSchema = z
  .object({
    roles: z.array(
      z.object({ id: z.uuid(), key: z.string(), name: z.string(), members: z.number().int() }),
    ),
    people: z.array(person),
    /** What this person may choose when posting. */
    poster: z.object({
      canPost: z.boolean(),
      emailConfigured: z.boolean().optional(),
      canPin: z.boolean(),
      canAddressAll: z.boolean(),
      hourlyLimit: z.number().int().nullable(),
      dailyLimit: z.number().int(),
    }),
  })
  .openapi("AnnouncementOptions");
export const deletionSchema = z
  .object({
    recipients: z.number().int(),
    reads: z.number().int(),
    notifications: z.number().int(),
    unread: z.number().int(),
    pendingDeliveries: z.number().int(),
  })
  .openapi("AnnouncementDeletion");
export const unreadSchema = z.object({ unread: z.number().int() }).openapi("AnnouncementUnread");
export const markedSchema = z.object({ marked: z.number().int() }).openapi("AnnouncementsMarked");
export const listQuery = z.object({ status: z.enum(["current", "expired"]).optional() });
export const idParam = z.object({ id: z.uuid() });
