import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import {
  describeLimit,
  LIMITS,
  SIGN_IN_BLOCK_STEPS_MS,
  SIGN_IN_STRICT_DIVISOR,
  type LimitName,
} from "../../lib/api-policy.ts";
import { clientInfo } from "../../lib/device.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { cidrContains, parseCidr } from "../app-routes/gateway-config.ts";

/** The per-address and per-account limits sign-in protection applies, in the order shown. */
const RULES: { name: LimitName; label: string }[] = [
  { name: "emailStart", label: "寄送登入碼" },
  { name: "emailVerify", label: "輸入登入碼" },
  { name: "signInAccountFailures", label: "同一帳號輸錯登入碼" },
];

const blockSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(["ip", "account"]),
    subject: z.string(),
    reason: z.string(),
    /** What it went past, as people read it. */
    reasonLabel: z.string(),
    level: z.number().int(),
    hits: z.number().int(),
    firstSeenAt: z.iso.datetime(),
    lastSeenAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    clearedAt: z.iso.datetime().nullable(),
    /** For an address: the network to trust if it is a known one (its /24, or /64 for IPv6). */
    suggestedNetwork: z.string().nullable(),
  })
  .openapi("SignInBlock");
const networkSchema = z
  .object({ id: z.uuid(), cidr: z.string(), label: z.string(), createdAt: z.iso.datetime() })
  .openapi("TrustedNetwork");
const overviewSchema = z
  .object({
    turnstile: z.boolean(),
    /** The address this request came from, and whether it is on a trusted network. */
    you: z.object({ address: z.string().nullable(), trusted: z.boolean() }),
    blocks: z.array(blockSchema),
    networks: z.array(networkSchema),
    rules: z.array(z.object({ name: z.string(), label: z.string(), limit: z.string() })),
    steps: z.array(z.number().int()),
    strictDivisor: z.number().int(),
  })
  .openapi("SignInProtection");
const newNetworkSchema = z
  .object({ cidr: z.string().trim().max(64), label: z.string().trim().min(1).max(80) })
  .strict()
  .openapi("NewTrustedNetwork");
const idParam = z.object({ id: z.uuid() });

const labelOf = (reason: string) => RULES.find((rule) => rule.name === reason)?.label ?? reason;

/** The /24 (IPv4) or the /64 (IPv6) an address is in. */
function networkAround(subject: string): string | null {
  if (subject.endsWith("/64")) return subject;
  const parts = subject.split(".");
  if (parts.length !== 4) return null;
  return `${parts.slice(0, 3).join(".")}.0/24`;
}

/**
 * 登入防護 for administrators: current blocks with 解除, and the trusted networks. (The site
 * key a sign-in page needs comes with `GET /api/v1/auth/email`.)
 */
export function registerSignInProtectionRoutes({
  app,
  db,
  config,
  protection,
  authenticateRequest,
}: RouteContext): void {
  async function admin(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }
  const errors = { 401: json(errorSchema), 403: json(errorSchema) };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/sign-in-protection",
      description: "Current and recent blocks (7 days), trusted networks and the limits.",
      responses: { 200: json(overviewSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const since = new Date(Date.now() - 7 * 86_400_000);
      const [blocks, networks] = await Promise.all([
        db.signInBlock.findMany({
          where: { OR: [{ expiresAt: { gt: since } }, { clearedAt: { gt: since } }] },
          orderBy: { lastSeenAt: "desc" },
          take: 200,
        }),
        db.trustedNetwork.findMany({ orderBy: { createdAt: "asc" } }),
      ]);
      const address = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress;
      return c.json(
        {
          turnstile: protection.enabled,
          you: { address, trusted: Boolean(await protection.trustedNetworkOf(address)) },
          blocks: blocks.map((block) => ({
            id: block.id,
            kind: block.kind === "IP" ? ("ip" as const) : ("account" as const),
            subject: block.subject,
            reason: block.reason,
            reasonLabel: labelOf(block.reason),
            level: block.level,
            hits: block.hits,
            firstSeenAt: block.firstSeenAt.toISOString(),
            lastSeenAt: block.lastSeenAt.toISOString(),
            expiresAt: block.expiresAt.toISOString(),
            clearedAt: block.clearedAt?.toISOString() ?? null,
            suggestedNetwork: block.kind === "IP" ? networkAround(block.subject) : null,
          })),
          networks: networks.map((network) => ({
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            createdAt: network.createdAt.toISOString(),
          })),
          rules: RULES.map((rule) => ({
            name: rule.name,
            label: rule.label,
            limit: describeLimit(LIMITS[rule.name]),
          })),
          steps: SIGN_IN_BLOCK_STEPS_MS.map((ms) => ms / 1000),
          strictDivisor: SIGN_IN_STRICT_DIVISOR,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/sign-in-protection/blocks/{id}/clear",
      description: "解除: the address or account may try again at once. Audited.",
      request: { params: idParam },
      responses: { 200: json(okSchema), 404: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const cleared = await db.$transaction(async (tx) => {
        const block = await tx.signInBlock.findFirst({
          where: { id, clearedAt: null, expiresAt: { gt: new Date() } },
        });
        if (!block) return false;
        await tx.signInBlock.update({
          where: { id },
          data: { clearedAt: new Date(), clearedById: result.auth.user.id },
        });
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "sign_in.unblock",
            targetType: block.kind === "IP" ? "ip" : "account",
            targetId: block.subject.slice(0, 200),
            outcome: "success",
            detail: { reason: block.reason, level: block.level },
          },
        });
        return true;
      });
      return cleared ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/sign-in-protection/networks",
      description:
        "Trusts a network: its addresses get no per-address sign-in limits or challenges, and their current blocks end. Audited.",
      request: { body: json(newNetworkSchema) },
      responses: {
        200: json(networkSchema),
        400: json(errorSchema),
        409: json(errorSchema),
        ...errors,
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const cidr = parseCidr(input.cidr);
      if (!cidr) return c.json({ error: "invalid_cidr" }, 400);
      // A network wider than a /8 (or an IPv6 /32) trusts too much of the internet.
      if (cidr.prefix < (cidr.family === 4 ? 8 : 32))
        return c.json({ error: "network_too_wide" }, 400);
      const created = await db.$transaction(async (tx) => {
        if (await tx.trustedNetwork.findUnique({ where: { cidr: cidr.text } })) return null;
        const row = await tx.trustedNetwork.create({
          data: { cidr: cidr.text, label: input.label, createdById: result.auth.user.id },
        });
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "sign_in.trust_network",
            targetType: "trusted_network",
            targetId: row.id,
            outcome: "success",
            detail: { cidr: row.cidr, label: row.label },
          },
        });
        // Its addresses are no longer blocked.
        const blocks = await tx.signInBlock.findMany({
          where: { kind: "IP", clearedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, subject: true },
        });
        // A block's subject is an address, or an IPv6 /64 written "prefix::/64".
        const covered = blocks.filter((block) =>
          cidrContains(cidr, block.subject.replace(/\/64$/, "")),
        );
        if (covered.length)
          await tx.signInBlock.updateMany({
            where: { id: { in: covered.map((block) => block.id) } },
            data: { clearedAt: new Date(), clearedById: result.auth.user.id },
          });
        return row;
      });
      protection.forgetTrusted();
      if (!created) return c.json({ error: "already_trusted" }, 409);
      return c.json(
        {
          id: created.id,
          cidr: created.cidr,
          label: created.label,
          createdAt: created.createdAt.toISOString(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/sign-in-protection/networks/{id}/delete",
      description: "Stops trusting a network. Audited.",
      request: { params: idParam },
      responses: { 200: json(okSchema), 404: json(errorSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const deleted = await db.$transaction(async (tx) => {
        const row = await tx.trustedNetwork.findUnique({ where: { id } });
        if (!row) return false;
        await tx.trustedNetwork.delete({ where: { id } });
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "sign_in.untrust_network",
            targetType: "trusted_network",
            targetId: id,
            outcome: "success",
            detail: { cidr: row.cidr, label: row.label },
          },
        });
        return true;
      });
      protection.forgetTrusted();
      return deleted ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}
