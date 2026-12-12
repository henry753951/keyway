import { createRoute, z } from "@hono/zod-openapi";
import { Prisma } from "../../generated/prisma/client.ts";
import { createUserSchema, errorSchema, userSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { adminVerificationError, json } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  automationCreated,
  automationKeyReplaced,
  automationRevoked,
} from "../notifications/catalog/automation.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { keyIdPattern, parsePublicKey, publicKeyField } from "./keys.ts";
import { issueChallenge } from "./sign-in.ts";

/** Addresses of automation accounts: RFC 2606 reserved, so no mail path ever sends to them. */
export const automationEmail = (username: string) => `${username}@automation.invalid`;

const keyLabel = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => !/[\p{C}]/u.test(value), "control characters");

const keySchema = z
  .object({
    keyId: z.string(),
    label: z.string(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
  })
  .openapi("AutomationKey");

const createSchema = z
  .object({
    username: createUserSchema.shape.username,
    displayName: createUserSchema.shape.displayName,
    roles: createUserSchema.shape.roles.default(["member"]),
    publicKey: publicKeyField,
    keyLabel,
  })
  .strict()
  .openapi("CreateAutomationAccount");

const detailSchema = z
  .object({ keys: z.array(keySchema), activeSessions: z.number().int() })
  .openapi("AutomationAccount");

const challengeSchema = z
  .object({
    username: z.string().min(1).max(64),
    keyId: z.string().regex(keyIdPattern),
  })
  .openapi("AutomationChallengeRequest");

const iso = (date: Date | null) => (date ? date.toISOString() : null);
const keyView = (key: {
  keyId: string;
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}) => ({
  keyId: key.keyId,
  label: key.label,
  createdAt: key.createdAt.toISOString(),
  lastUsedAt: iso(key.lastUsedAt),
  revokedAt: iso(key.revokedAt),
});

/**
 * Automation test accounts: administrators create, re-key and revoke them; the CLI fetches a
 * sign-in challenge (the token itself comes from the OIDC grant, sign-in.ts). Every management
 * step needs a person's recent 確認是你本人: a key sign-in never counts as one.
 */
export function registerAutomationRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  // Register the same OpenAPI contract for every deployment, but refuse disabled requests
  // before validation, account lookup, or issuing a challenge.
  if (!config.AUTOMATION_ENABLED) {
    for (const path of [
      "/api/v1/cli/automation/challenge",
      "/api/v1/admin/automation-accounts",
      "/api/v1/admin/automation-accounts/*",
    ])
      app.use(path, async (c) => c.json({ error: "not_found" }, 404));
  }
  /** An administrator who is a person and verified within five minutes, or the refusal. */
  async function humanAdmin(
    c: Parameters<typeof authenticateRequest>[0],
  ): Promise<Authenticated | { error: string; status: 401 | 403 }> {
    const auth = await authenticateRequest(c);
    if (!auth) return { error: "unauthorized", status: 401 };
    if (!hasAdminRole(auth) || auth.user.kind !== "PERSON")
      return { error: "forbidden", status: 403 };
    const refusal = adminVerificationError(auth);
    if (refusal) return { error: refusal, status: 403 };
    return auth;
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/cli/automation/challenge",
      description:
        "A sign-in challenge for an automation test account's key (60 seconds). The answer is the same for an unknown account or key. Sign the `keyway.automation-login/1` document and redeem it with the `urn:keyway:params:oauth:grant-type:automation-key` grant.",
      request: { body: json(challengeSchema) },
      responses: {
        200: json(
          z
            .object({ challengeId: z.uuid(), challenge: z.string(), expiresAt: z.iso.datetime() })
            .openapi("AutomationChallenge"),
        ),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const issued = await issueChallenge(db, c.req.valid("json"));
      if (issued === "limited") return c.json({ error: "rate_limited" }, 429);
      return c.json(issued, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/automation-accounts",
      description:
        "Creates an automation test account with its public key. It is ACTIVE at once, has the address `<username>@automation.invalid` (never mailed) and signs in only with the key. An automation test account is never an administrator: the admin role is refused (409 automation_admin_not_allowed).",
      request: { body: json(createSchema) },
      responses: {
        201: json(userSchema.extend({ key: keySchema }).openapi("CreatedAutomationAccount")),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await humanAdmin(c);
      if ("error" in auth) return c.json({ error: auth.error }, auth.status);
      const input = c.req.valid("json");
      if (input.roles.includes("admin"))
        return c.json({ error: "automation_admin_not_allowed" }, 409);
      const key = parsePublicKey(input.publicKey);
      if (!key) return c.json({ error: "invalid_public_key" }, 400);
      const username = input.username.toLowerCase();
      try {
        const created = await db.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              username,
              email: automationEmail(username),
              displayName: input.displayName,
              status: "ACTIVE",
              activatedAt: new Date(),
              kind: "AUTOMATION",
              roles: { create: input.roles.map((role) => ({ role: { connect: { key: role } } })) },
            },
            include: { roles: { include: { role: true } } },
          });
          const row = await tx.automationKey.create({
            data: {
              userId: user.id,
              keyId: key.keyId,
              publicKey: new Uint8Array(key.raw),
              label: input.keyLabel,
              createdById: auth.user.id,
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "automation.create",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
              detail: { roles: input.roles, keyId: key.keyId, keyLabel: input.keyLabel },
            },
          });
          await notify(tx, automationCreated, {
            recipients: await adminRecipients(tx),
            subject: { type: "user", id: user.id },
            actorId: auth.user.id,
            data: {
              username: user.username,
              displayName: user.displayName,
            },
            dedupeKey: `membership.automation_created:${user.id}`,
          });
          return { user, key: row };
        });
        return c.json(
          {
            id: created.user.id,
            username: created.user.username,
            email: created.user.email,
            displayName: created.user.displayName,
            status: created.user.status,
            kind: created.user.kind,
            nasTier: created.user.nasTier,
            roles: created.user.roles.map((row) => row.role.key),
            key: keyView(created.key),
          },
          201,
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const target = JSON.stringify(error.meta ?? {});
          return c.json(
            { error: target.includes("keyId") ? "key_in_use" : "identity_exists" },
            409,
          );
        }
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/automation-accounts/{id}",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(detailSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await humanAdmin(c);
      if ("error" in auth) return c.json({ error: auth.error }, auth.status);
      const id = c.req.valid("param").id;
      const user = await db.user.findFirst({
        where: { id, kind: "AUTOMATION" },
        include: { automationKeys: { orderBy: { createdAt: "desc" } } },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      const activeSessions = await db.session.count({
        where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      return c.json({ keys: user.automationKeys.map(keyView), activeSessions }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/automation-accounts/{id}/key",
      description:
        "Replaces the account's key. The old key stops at once and the account's sessions end.",
      request: {
        params: z.object({ id: z.uuid() }),
        body: json(z.object({ publicKey: publicKeyField, keyLabel }).openapi("AutomationKeyInput")),
      },
      responses: {
        200: json(keySchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await humanAdmin(c);
      if ("error" in auth) return c.json({ error: auth.error }, auth.status);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      const key = parsePublicKey(input.publicKey);
      if (!key) return c.json({ error: "invalid_public_key" }, 400);
      try {
        const row = await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
          const user = await tx.user.findFirst({
            where: { id, kind: "AUTOMATION", status: "ACTIVE" },
          });
          if (!user) return null;
          const now = new Date();
          await tx.automationKey.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.automationChallenge.deleteMany({ where: { userId: id, consumedAt: null } });
          await tx.session.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: now },
          });
          const created = await tx.automationKey.create({
            data: {
              userId: id,
              keyId: key.keyId,
              publicKey: new Uint8Array(key.raw),
              label: input.keyLabel,
              createdById: auth.user.id,
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "automation.key_replace",
              targetType: "user",
              targetId: id,
              outcome: "success",
              detail: { keyId: key.keyId, keyLabel: input.keyLabel },
            },
          });
          await notify(tx, automationKeyReplaced, {
            recipients: await adminRecipients(tx),
            subject: { type: "user", id },
            actorId: auth.user.id,
            data: {
              username: user.username,
              displayName: user.displayName,
              keyLabel: input.keyLabel,
            },
            dedupeKey: `membership.automation_key_replaced:${created.id}`,
          });
          return created;
        });
        if (!row) return c.json({ error: "not_found" }, 404);
        return c.json(keyView(row), 200);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "key_in_use" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/automation-accounts/{id}/revoke",
      description: "Disables a test account permanently and revokes its key and sessions.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(userSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await humanAdmin(c);
      if ("error" in auth) return c.json({ error: auth.error }, auth.status);
      const id = c.req.valid("param").id;
      const user = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const current = await tx.user.findFirst({ where: { id, kind: "AUTOMATION" } });
        if (!current) return null;
        const now = new Date();
        const updated = await tx.user.update({
          where: { id },
          data: { status: "DISABLED" },
          include: { roles: { include: { role: true } } },
        });
        const keys = await tx.automationKey.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.automationChallenge.deleteMany({ where: { userId: id, consumedAt: null } });
        const sessions = await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: now },
        });
        if (current.status !== "DISABLED" || keys.count || sessions.count) {
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "automation.revoke",
              targetType: "user",
              targetId: id,
              outcome: "success",
              detail: { sessions: sessions.count, keys: keys.count },
            },
          });
          await notify(tx, automationRevoked, {
            recipients: await adminRecipients(tx),
            subject: { type: "user", id },
            actorId: auth.user.id,
            data: { username: updated.username, displayName: updated.displayName },
            dedupeKey: `membership.automation_revoked:${id}`,
          });
        }
        return updated;
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          kind: user.kind,
          nasTier: user.nasTier,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );
}
