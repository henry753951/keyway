import { randomBytes, randomUUID } from "node:crypto";
import type { Adapter, KoaContextWithOIDC, Provider } from "oidc-provider";
import { errors } from "oidc-provider";
import { LIMITS } from "../../lib/api-policy.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { sessionDigest, sessionToken } from "../../lib/security.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import {
  CLI_CLIENT_ID,
  CLI_FULL_SCOPE,
  cliClientMetadata,
  portalResource,
} from "../cli-access/client.ts";
import { cliResourceServer } from "../cli-access/tokens.ts";
import { automationSignedIn } from "../notifications/catalog/automation.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import {
  AUTOMATION_GRANT,
  AUTOMATION_SESSION_SECONDS,
  CHALLENGE_SECONDS,
  issuedRecently,
  readLoginDocument,
  signatureValid,
} from "./keys.ts";

/** The sign-in challenge for `username`'s live key `keyId`; an unknown pair gets a decoy. */
export async function issueChallenge(
  db: Db,
  input: { username: string; keyId: string },
): Promise<{ challengeId: string; challenge: string; expiresAt: string } | "limited"> {
  const username = input.username.trim().toLowerCase();
  // Apply the same atomic budget to unknown and known names before looking up a key.
  if (await overLimit(db, LIMITS.automationChallenge, username)) return "limited";
  const challenge = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CHALLENGE_SECONDS * 1000);
  const key = await db.automationKey.findFirst({
    where: {
      keyId: input.keyId,
      revokedAt: null,
      user: { username, kind: "AUTOMATION", status: "ACTIVE" },
    },
    select: { userId: true },
  });
  // Same answer for an unknown name or key, so the endpoint does not list accounts.
  if (!key) return { challengeId: randomUUID(), challenge, expiresAt: expiresAt.toISOString() };
  const row = await db.automationChallenge.create({
    data: { userId: key.userId, keyId: input.keyId, challenge, expiresAt },
    select: { id: true },
  });
  return { challengeId: row.id, challenge, expiresAt: expiresAt.toISOString() };
}

type SignInInput = {
  challengeId: string;
  assertion: string;
  signature: string;
  userAgent: string | null;
  ipAddress: string | null;
};

/**
 * Checks a signed login against its challenge and the account's live key and, when it holds,
 * creates the CLI session (fresh verification time, 12 hours), audits and tells administrators.
 * Null for every refusal; a challenge that was found is used up either way.
 */
export async function automationSignIn(
  db: Db,
  config: Pick<Config, "PUBLIC_ORIGIN" | "AUTOMATION_ENABLED">,
  input: SignInInput,
): Promise<{ userId: string; sessionId: string } | null> {
  if (
    !config.AUTOMATION_ENABLED ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.challengeId)
  )
    return null;
  const now = new Date();
  const challenge = await db.automationChallenge.findFirst({
    where: { id: input.challengeId, consumedAt: null, expiresAt: { gt: now } },
  });
  if (!challenge) return null;
  const consumed = await db.automationChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: now },
  });
  if (consumed.count !== 1) return null;
  const read = readLoginDocument(input.assertion);
  const key = await db.automationKey.findFirst({
    where: { userId: challenge.userId, keyId: challenge.keyId, revokedAt: null },
    include: { user: { select: { username: true, displayName: true } } },
  });
  const valid =
    read !== null &&
    key !== null &&
    read.doc.origin === new URL(config.PUBLIC_ORIGIN).origin &&
    read.doc.username === key.user.username &&
    read.doc.keyId === challenge.keyId &&
    read.doc.challenge === challenge.challenge &&
    issuedRecently(read.doc.issuedAt, now) &&
    signatureValid(key.publicKey, read.bytes, input.signature);
  if (!valid || !key) {
    await db.auditEvent.create({
      data: {
        actorId: null,
        action: "automation.sign_in",
        targetType: "user",
        targetId: challenge.userId,
        outcome: "failure",
        detail: { keyId: challenge.keyId },
      },
    });
    return null;
  }
  return db.$transaction(async (tx) => {
    // The account may have been revoked since the challenge: decide under its row lock.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${challenge.userId}::uuid FOR UPDATE`;
    const user = await tx.user.findFirst({
      where: {
        id: challenge.userId,
        kind: "AUTOMATION",
        status: "ACTIVE",
        mfaRecoveryRequired: false,
        username: key.user.username,
        roles: { none: { role: { key: "admin" } } },
      },
    });
    if (!user || challenge.expiresAt <= new Date()) return null;
    const live = await tx.automationKey.updateMany({
      where: { id: key.id, revokedAt: null },
      data: { lastUsedAt: now },
    });
    if (live.count !== 1) return null;
    const session = await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: "AUTOMATION_KEY",
        acceptsSignInRequests: false,
        verifiedAt: now,
        expiresAt: new Date(now.getTime() + AUTOMATION_SESSION_SECONDS * 1000),
        userAgent: `自動化測試 · ${key.label}`.slice(0, 200),
        ipAddress: input.ipAddress?.slice(0, 64) ?? null,
      },
      select: { id: true },
    });
    await tx.auditEvent.create({
      data: {
        actorId: user.id,
        action: "automation.sign_in",
        targetType: "session",
        targetId: session.id,
        outcome: "success",
        detail: { keyId: key.keyId, keyLabel: key.label },
      },
    });
    await notify(tx, automationSignedIn, {
      recipients: await adminRecipients(tx),
      subject: { type: "user", id: user.id },
      actorId: user.id,
      data: { username: user.username, displayName: user.displayName, keyLabel: key.label },
      dedupeKey: `membership.automation_signed_in:${session.id}`,
    });
    return { userId: user.id, sessionId: session.id };
  });
}

const param = (params: unknown, name: string): string | undefined => {
  const value = (params as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" ? value : undefined;
};

/**
 * `urn:keyway:params:oauth:grant-type:automation-key` for the CLI client: a signed challenge in,
 * the same opaque access token and rotating refresh token as a browser-approved sign-in out. The
 * grant is bound to the new session like every CLI grant, so revoking the session (or the
 * account) ends its tokens and refreshes.
 */
export function useAutomationGrant(
  provider: Provider,
  config: Config,
  db: Db,
  bindings: Pick<Adapter, "upsert">,
): void {
  if (!config.AUTOMATION_ENABLED) return;
  const allowed = new Set(CLI_FULL_SCOPE.split(" "));
  provider.registerGrantType(
    AUTOMATION_GRANT,
    async (ctx: KoaContextWithOIDC) => {
      const { client, params } = ctx.oidc;
      if (client?.clientId !== CLI_CLIENT_ID)
        throw new errors.UnauthorizedClient("automation sign-in is for the keyway CLI only");
      const resource = param(params, "resource");
      if (resource !== portalResource(config)) throw new errors.InvalidTarget();
      const server = cliResourceServer(config, resource, client.clientId);
      if (!server) throw new errors.InvalidTarget();
      const challengeId = param(params, "challenge_id");
      const assertion = param(params, "assertion");
      const signature = param(params, "signature");
      if (!challengeId || !assertion || !signature)
        throw new errors.InvalidRequest("challenge_id, assertion and signature are required");
      const requested = (param(params, "scope") ?? cliClientMetadata.scope ?? "").split(" ");
      if (requested.some((s) => s && !allowed.has(s)))
        throw new errors.InvalidScope("Unsupported automation scope", CLI_FULL_SCOPE);
      const scope = [...new Set([...requested, "offline_access"])].filter(Boolean).join(" ");
      const signedIn = await automationSignIn(db, config, {
        challengeId,
        assertion,
        signature,
        userAgent: ctx.get("user-agent") || null,
        ipAddress: ctx.ip || null,
      });
      if (!signedIn) throw new errors.InvalidGrant("automation sign-in refused");

      const grant = new provider.Grant({ accountId: signedIn.userId, clientId: client.clientId });
      grant.addOIDCScope(scope);
      grant.addResourceScope(resource, server.scope);
      const grantId = await grant.save();
      await bindings.upsert(
        grantId,
        { grantId, sessionId: signedIn.sessionId, cli: true },
        AUTOMATION_SESSION_SECONDS,
      );
      // Listed with the CLI sessions like any other CLI sign-in (full scope).
      await db.cliSession.create({
        data: {
          sessionId: signedIn.sessionId,
          userId: signedIn.userId,
          grantId,
          deviceLabel: "自動化測試",
        },
      });
      const at = new provider.AccessToken({
        accountId: signedIn.userId,
        client,
        grantId,
        gty: AUTOMATION_GRANT,
      });
      at.resourceServer = new provider.ResourceServer(resource, server);
      at.scope = grant.getResourceScopeFiltered(resource, new Set(scope.split(" "))) || undefined;
      const accessToken = await at.save();
      const rt = new provider.RefreshToken({
        accountId: signedIn.userId,
        client,
        grantId,
        gty: AUTOMATION_GRANT,
        scope,
        resource,
        rotations: 0,
        authTime: Math.floor(Date.now() / 1000),
      });
      const refreshToken = await rt.save();
      ctx.body = {
        access_token: accessToken,
        expires_in: at.expiration,
        token_type: "Bearer",
        refresh_token: refreshToken,
        scope,
      };
    },
    ["challenge_id", "assertion", "signature", "resource", "scope"],
  );
}
