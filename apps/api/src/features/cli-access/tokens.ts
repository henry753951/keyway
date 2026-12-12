import type Provider from "oidc-provider";
import type { Adapter, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { isActiveSession } from "../../lib/security.ts";
import { redeemingCliCode } from "./interaction.ts";
import { pendingApproval } from "./session.ts";
import { CLI_ACCESS_TOKEN_SECONDS, CLI_CLIENT_ID, portalResource } from "./client.ts";

/** Who a Keyway API access token speaks for: the CLI central session it is bound to. */
export type BearerGrant = { sessionId: string; userId: string };
/** Resolves `Authorization: Bearer` values for the Keyway API; null for anything not valid. */
export type AccessTokenResolver = (token: string) => Promise<BearerGrant | null>;

type Bindings = Pick<Adapter, "find">;

async function boundSession(
  db: Db,
  bindings: Bindings,
  grantId: string,
  accountId: string,
  automation: boolean,
) {
  const binding = await bindings.find(grantId);
  const sessionId = typeof binding?.sessionId === "string" ? binding.sessionId : null;
  if (binding?.cli !== true || !sessionId) return null;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      authMethod: true,
      cliSession: { select: { grantId: true } },
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: {
        select: {
          kind: true,
          status: true,
          mfaRecoveryRequired: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      },
    },
  });
  if (session?.cliSession?.grantId !== grantId) return null;
  if (
    session.user.kind === "AUTOMATION" &&
    (!automation ||
      session.authMethod !== "AUTOMATION_KEY" ||
      session.user.roles.some((x) => x.role.key === "admin"))
  )
    return null;
  return isActiveSession(session) && session.userId === accountId ? session : null;
}

/**
 * Whether a CLI grant may act for `accountId` in oidc-provider (`findAccount`): while it is bound
 * to an active CLI session, or, still pending, only for the code redemption that activates it.
 */
export async function cliGrantUsable(
  ctx: KoaContextWithOIDC,
  db: Db,
  bindings: Bindings,
  grantId: string,
  accountId: string,
  automation: boolean,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  if (binding?.cli !== true) return false;
  if (typeof binding.sessionId === "string")
    return Boolean(await boundSession(db, bindings, grantId, accountId, automation));
  return redeemingCliCode(ctx.oidc) && Boolean(await pendingApproval(db, binding, accountId));
}

/**
 * In-process access-token lookup for the Keyway API (no HTTP round trip): only unexpired CLI
 * tokens issued for the Keyway API resource whose grant is still bound to an active session.
 */
export function createAccessTokenResolver(
  provider: Provider,
  db: Db,
  config: Config,
  bindings: Bindings,
): AccessTokenResolver {
  const audience = portalResource(config);
  return async (value) => {
    if (!value || value.length > 512) return null;
    const token = await provider.AccessToken.find(value);
    if (
      !token?.isValid ||
      token.clientId !== CLI_CLIENT_ID ||
      token.aud !== audience ||
      !token.accountId ||
      !token.grantId
    )
      return null;
    const grant = await provider.Grant.find(token.grantId);
    if (!grant || grant.clientId !== CLI_CLIENT_ID || grant.accountId !== token.accountId)
      return null;
    const session = await boundSession(
      db,
      bindings,
      token.grantId,
      token.accountId,
      config.AUTOMATION_ENABLED,
    );
    return session ? { sessionId: session.id, userId: session.userId } : null;
  };
}

/**
 * Resource servers for RFC 8707: opaque, five-minute tokens, for the CLI client only. Access tokens
 * name no resource scopes: a session's scope is read from its CLI session row on every request
 * (api-guard), so it is never a token claim that could go stale.
 */
export function cliResourceServer(config: Config, resource: string, clientId: string) {
  if (clientId !== CLI_CLIENT_ID || resource !== portalResource(config)) return null;
  return {
    scope: "",
    audience: resource,
    accessTokenTTL: CLI_ACCESS_TOKEN_SECONDS,
    accessTokenFormat: "opaque" as const,
  };
}
