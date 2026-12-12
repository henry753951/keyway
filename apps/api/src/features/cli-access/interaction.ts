import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import type { Adapter, InteractionResults, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { visitorAddress } from "../../lib/device.ts";
import { isActiveSession } from "../../lib/security.ts";
import { CLI_CLIENT_ID, sanitizeDeviceName } from "./client.ts";
import { cliConfirmPage, cliPageCsp, handOverPage, pageNonce, type HandOver } from "./pages.ts";
import {
  activateCliGrant,
  CLI_PENDING_SECONDS,
  pendingApproval,
  pendingBinding,
  type CliDevice,
} from "./session.ts";

type Interaction = Awaited<ReturnType<Provider["interactionDetails"]>>;
type BrowserSession = {
  id: string;
  userId: string;
  authMethod: Parameters<typeof pendingBinding>[1]["authMethod"];
  verifiedAt: Date;
};

export class CliInteractionError extends Error {}

/**
 * Whether the CLI asked for a re-verification (`max_age=0`, which oidc-provider turns into
 * `prompt=login`): browser flow from the request, device flow from its device code.
 */
export async function cliStepUpRequested(provider: Provider, details: Interaction) {
  if (typeof details.deviceCode === "string") {
    const code = await provider.DeviceCode.find(details.deviceCode);
    return (code?.deviceInfo as { stepUp?: unknown } | undefined)?.stepUp === true;
  }
  const prompt = details.params.prompt;
  return typeof prompt === "string" && prompt.split(" ").includes("login");
}

/**
 * Completes a CLI sign-in approved by the browser's central session: a fresh grant with a
 * pending approval, and the login + consent results. Nothing is signed in yet: the CLI's own
 * session is created only when the CLI redeems its code (see `useCliActivation`), so an
 * approval nobody redeems (a cancelled CLI, a reopened link) leaves no device behind. Earlier
 * CLI grants of this person stay untouched.
 */
export async function approveCliInteraction(
  deps: { provider: Provider; config: Config; bindings: Adapter },
  req: IncomingMessage,
  details: Interaction,
  session: BrowserSession,
): Promise<InteractionResults> {
  const { provider, config, bindings } = deps;
  let device: CliDevice;
  const requested: unknown = details.params.scope;
  if (typeof details.deviceCode === "string") {
    const code = await provider.DeviceCode.find(details.deviceCode);
    if (!code || code.clientId !== CLI_CLIENT_ID)
      throw new CliInteractionError("device code unavailable");
    const info = (code.deviceInfo ?? {}) as {
      ip?: unknown;
      name?: unknown;
    };
    device = {
      name: sanitizeDeviceName(info.name),
      ipAddress: typeof info.ip === "string" ? info.ip : null,
      flow: "device",
    };
  } else {
    device = {
      name: sanitizeDeviceName(details.params.device_name),
      ipAddress: browserAddress(req, config),
      flow: "browser",
    };
  }
  const base = typeof requested === "string" ? requested : "openid";
  const grant = new provider.Grant({ accountId: session.userId, clientId: CLI_CLIENT_ID });
  grant.addOIDCScope(base);
  const grantId = await grant.save();
  await bindings.upsert(grantId, pendingBinding(grantId, session, device), CLI_PENDING_SECONDS);
  return {
    login: {
      accountId: session.userId,
      amr: [session.authMethod.toLowerCase()],
      ts: Math.floor(session.verifiedAt.getTime() / 1000),
      remember: false,
    },
    consent: { grantId },
  };
}

/**
 * Login-prompt check for the CLI: every new authorization request goes through the interaction
 * (so each sign-in gets its own grant); the resumed request after it is accepted only when its
 * fresh grant carries this person's pending approval from a still-active browser session (or,
 * already redeemed, an active CLI session).
 */
export async function cliLoginRequired(
  ctx: KoaContextWithOIDC,
  db: Db,
  bindings: Pick<Adapter, "find">,
): Promise<boolean> {
  const accountId = ctx.oidc.session?.accountId;
  const grantId = ctx.oidc.result?.consent?.grantId;
  if (!accountId || typeof grantId !== "string") return true;
  const binding = await bindings.find(grantId);
  if (binding?.cli !== true) return true;
  if (typeof binding.sessionId !== "string")
    return !(await pendingApproval(db, binding, accountId));
  const session = await db.session.findUnique({
    where: { id: binding.sessionId },
    select: {
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return !(isActiveSession(session) && session.userId === accountId);
}

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** Whether this request is the CLI redeeming an authorization or device code. */
export function redeemingCliCode(oidc: KoaContextWithOIDC["oidc"] | undefined): boolean {
  const grantType = oidc?.params?.grant_type;
  return (
    oidc?.route === "token" &&
    oidc.client?.clientId === CLI_CLIENT_ID &&
    (grantType === "authorization_code" || grantType === DEVICE_GRANT)
  );
}

/**
 * After a successful code redemption at the token endpoint, the pending approval becomes the
 * CLI's session. If it can no longer be activated (lapsed, browser signed out, account
 * changed), the just-issued tokens are revoked with their grant and the CLI gets
 * `invalid_grant` instead.
 */
export function useCliActivation(provider: Provider, db: Db, bindings: Adapter) {
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.status !== 200 || !redeemingCliCode(ctx.oidc)) return;
    const source = ctx.oidc.entities.AuthorizationCode ?? ctx.oidc.entities.DeviceCode;
    if (!source?.grantId || !source.accountId) return;
    const activated = await activateCliGrant(db, bindings, source.grantId, source.accountId);
    if (activated) {
      return;
    }
    await bindings.revokeByGrantId(source.grantId);
    ctx.status = 400;
    ctx.body = {
      error: "invalid_grant",
      error_description: "the sign-in approval is no longer valid",
    };
  });
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]"]);

/**
 * The browser flow's last redirect, to the CLI's loopback callback, becomes a Keyway page
 * (已核准／已拒絕) that hands over to the terminal: a browser tab continues after a short beat,
 * an installed Keyway app opens the callback in a browser tab instead of its own window.
 */
export function useCliHandOver(provider: Provider, config: Config) {
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route !== "resume" || ctx.oidc.client?.clientId !== CLI_CLIENT_ID) return;
    if (ctx.status !== 302 && ctx.status !== 303) return;
    const location = ctx.response.get("location");
    const registered = ctx.oidc.params?.redirect_uri;
    if (!location || typeof registered !== "string") return;
    const target = new URL(location);
    const expected = new URL(registered);
    if (
      target.protocol !== "http:" ||
      !LOOPBACK_HOSTS.has(target.hostname) ||
      target.origin !== expected.origin ||
      target.pathname !== expected.pathname
    )
      return;
    const error = target.searchParams.get("error");
    const kind: HandOver =
      error === "access_denied"
        ? "denied"
        : !error && target.searchParams.get("code")
          ? "approved"
          : "failed";
    const nonce = pageNonce();
    ctx.remove("Location");
    ctx.status = 200;
    ctx.type = "html";
    ctx.set("Cache-Control", "no-store");
    ctx.set("Content-Security-Policy", cliPageCsp(nonce));
    ctx.body = handOverPage({
      kind,
      callback: target.href,
      portalOrigin: config.PUBLIC_ORIGIN,
      nonce,
      deviceName: sanitizeDeviceName(ctx.oidc.params?.device_name),
    });
  });
}

/**
 * One link, one decision: the key of a loopback authorization request (client, PKCE challenge
 * and state). Opening the same `keyway auth login` link again after 核准 or 拒絕 shows
 * 這個登入連結已用過 instead of a second approval.
 */
export function cliRequestKey(params: Interaction["params"]): string {
  const parts = [params.client_id, params.code_challenge, params.state].map((value) =>
    typeof value === "string" ? value : "",
  );
  return `cli-request:${createHash("sha256").update(JSON.stringify(parts)).digest("hex")}`;
}

type RequestMarks = Pick<Adapter, "find" | "upsert" | "consume">;

/** Whether the request may still be decided; records it as opened (for the Interaction TTL). */
export async function openCliRequest(marks: RequestMarks, key: string, ttl: number) {
  const mark = await marks.find(key);
  if (mark?.consumed) return false;
  if (!mark) await marks.upsert(key, { cliRequest: true }, ttl);
  return true;
}

/** Atomically takes the request's one decision; false when it was already decided. */
export async function claimCliRequest(marks: RequestMarks, key: string, ttl: number) {
  try {
    await marks.consume(key);
    return true;
  } catch {
    if (await marks.find(key)) return false;
    await marks.upsert(key, { cliRequest: true }, ttl);
    try {
      await marks.consume(key);
      return true;
    } catch {
      return false;
    }
  }
}

/** The browser's address: the socket, or the verified forwarded hop from a trusted proxy. */
function browserAddress(req: IncomingMessage, config: Config): string | null {
  return visitorAddress(
    req.socket.remoteAddress,
    (name) => {
      const value = req.headers[name];
      return typeof value === "string" ? value : undefined;
    },
    config.TRUST_PROXY,
    config.TRUSTED_PROXY_IPS,
  );
}

/**
 * The browser (loopback) flow's 核准 Keyway CLI？ page, posting `decision` back to the
 * interaction. The redirect chain after the POST ends on this origin (the hand-over page), so
 * `form-action 'self'` is enough.
 */
export function cliBrowserConfirmation(
  req: IncomingMessage,
  config: Config,
  details: Interaction,
  path: string,
  username: string,
  stepUp: boolean,
): { html: string; csp: string } {
  const nonce = pageNonce();
  return {
    html: cliConfirmPage({
      action: path,
      approve: { decision: "approve" },
      stepUp,
      deny: { decision: "deny" },
      deviceName: sanitizeDeviceName(details.params.device_name),
      ipAddress: browserAddress(req, config),
      requestedAt: typeof details.iat === "number" ? new Date(details.iat * 1000) : null,
      username,
      nonce,
    }),
    csp: cliPageCsp(nonce),
  };
}

export async function readDecisionForm(
  req: IncomingMessage,
): Promise<{ decision: string | null } | null> {
  let body = "";
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > 16_384) return null;
  }
  const form = new URLSearchParams(body);
  return { decision: form.get("decision") };
}
