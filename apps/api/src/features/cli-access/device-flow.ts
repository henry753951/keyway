import { isSameOriginPost } from "../../idp/same-origin.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import type { Configuration, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import {
  cookieFromHeader,
  isActiveSession,
  isRecentSignIn,
  sessionCookieName,
  sessionDigest,
} from "../../lib/security.ts";
import {
  CLI_CLIENT_ID,
  CLI_DEVICE_CODE_SECONDS,
  CLI_POLL_INTERVAL_SECONDS,
  sanitizeDeviceName,
} from "./client.ts";
import {
  isMatchNumber,
  loginHint,
  matchChoices,
  matchDecision,
  matchNumber,
  MATCH_RESPONSE_PARAM,
  promptLoginApproval,
} from "./login-request.ts";
import {
  cliConfirmPage,
  cliPageCsp,
  deviceInputPage,
  deviceResultPage,
  pageNonce,
  type DeviceResult,
  type ReturnTo,
} from "./pages.ts";

/** oidc-provider's verification page; also where Keyway login returns to. */
export const DEVICE_VERIFICATION_PATH = "/device";
const USER_CODE = /^[A-Za-z0-9 -]{1,16}$/;
const INVALID_CODE = "代碼不正確，請確認後重新輸入。";

type DeviceInfo = {
  ip?: unknown;
  name?: unknown;
  requestedAt?: unknown;
  stepUp?: unknown;
  /** The number the terminal shows when the request named an account (`login_hint`). */
  match?: unknown;
};
const MAX_FORM_BYTES = 16 * 1024;

/** The url-encoded form of a POST, read once; oidc-provider then reads it from `req.body`. */
async function readForm(req: IncomingMessage): Promise<Record<string, string | string[]> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_FORM_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  const parsed = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  const form: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of parsed) {
    const previous = form[key];
    form[key] =
      previous === undefined
        ? value
        : Array.isArray(previous)
          ? [...previous, value]
          : [previous, value];
  }
  return form;
}

/** The signed-in central session behind this browser request, if it may approve a sign-in. */
async function approver(db: Db, config: Config, req: IncomingMessage) {
  const token = cookieFromHeader(req.headers.cookie, sessionCookieName(config.PUBLIC_ORIGIN));
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sessionDigest(token) },
    include: { user: true },
  });
  return isActiveSession(session) ? session : null;
}

type PageContext = Pick<KoaContextWithOIDC, "status" | "type" | "set" | "body" | "req">;

/** Each page gets its own script nonce; `page` builds the markup with it. */
function render(ctx: PageContext, page: (nonce: string) => string, status = 200) {
  const nonce = pageNonce();
  ctx.status = status;
  ctx.type = "html";
  ctx.set("Cache-Control", "no-store");
  ctx.set("Referrer-Policy", "no-referrer");
  ctx.set("Content-Security-Policy", cliPageCsp(nonce));
  ctx.body = page(nonce);
}

/**
 * Remembers, for the length of one device sign-in, that it started on the dashboard's CLI 裝置
 * page (`/device?user_code=…&from=devices`), so 回到單一入口 returns there. Only this fixed
 * value is accepted; it never carries a URL.
 */
function fromCookieName(issuer: string) {
  return new URL(issuer).protocol === "https:" ? "__Secure-keyway_cli_from" : "keyway_cli_from_dev";
}

/** A device result page for `render`, returning to where this sign-in started. */
function result(
  ctx: Pick<KoaContextWithOIDC, "req">,
  config: Config,
  issuer: string,
  kind: DeviceResult,
  deviceName?: string | null,
) {
  const to = returnTo(ctx, issuer);
  return (nonce: string) =>
    deviceResultPage({ kind, nonce, deviceName, portalOrigin: config.PUBLIC_ORIGIN, returnTo: to });
}

function returnTo(ctx: Pick<KoaContextWithOIDC, "req">, issuer: string): ReturnTo {
  return cookieFromHeader(ctx.req.headers.cookie, fromCookieName(issuer)) === "devices"
    ? "devices"
    : "apps";
}

/** The anti-forgery value and action of oidc-provider's own form, reused by our markup. */
function formParts(form: string) {
  return {
    action: /action="([^"]+)"/.exec(form)?.[1] ?? DEVICE_VERIFICATION_PATH,
    xsrf: /name="xsrf" value="([^"]+)"/.exec(form)?.[1] ?? "",
  };
}

function loginRedirect(
  config: Config,
  issuer: string,
  userCode?: string,
  page = "login",
  from: ReturnTo = "apps",
) {
  const target = new URL(DEVICE_VERIFICATION_PATH, issuer);
  if (userCode) target.searchParams.set("user_code", userCode);
  if (from === "devices") target.searchParams.set("from", "devices");
  return `${config.PUBLIC_ORIGIN}/${page}?returnTo=${encodeURIComponent(target.href)}`;
}

/** `features.deviceFlow` for the CLI: RFC 8628 with server-rendered Traditional Chinese pages. */
export function cliDeviceFlow(
  config: Config,
  db: Db,
  issuer: string,
): NonNullable<NonNullable<Configuration["features"]>["deviceFlow"]> {
  return {
    enabled: true,
    charset: "base-20",
    mask: "****-****",
    deviceInfo: (ctx) => ({
      ip: ctx.ip,
      name: sanitizeDeviceName(ctx.oidc.params?.device_name),
      requestedAt: Date.now(),
      // `max_age=0` (re-verification): oidc-provider turns it into a login prompt.
      stepUp: ctx.oidc.prompts.has("login"),
      // Named an account: number matching. Kept whether or not it exists.
      ...(loginHint(ctx.oidc.params?.login_hint) !== null && { match: matchNumber() }),
    }),
    userCodeInputSource: (ctx, form, _out, err) => {
      const { action, xsrf } = formParts(form);
      if (!err) {
        const prefill = ctx.state.keywayUserCode;
        return render(ctx, (nonce) =>
          deviceInputPage({
            action,
            xsrf,
            nonce,
            userCode: typeof prefill === "string" ? prefill : undefined,
          }),
        );
      }
      if (["NotFoundError", "NoCodeError"].includes(err.name))
        return render(
          ctx,
          (nonce) => deviceInputPage({ action, xsrf, nonce, error: INVALID_CODE }),
          400,
        );
      const known: Record<string, DeviceResult> = {
        AbortedError: "denied",
        ExpiredError: "expired",
        AlreadyUsedError: "used",
      };
      const kind = known[err.name] ?? "failed";
      return render(ctx, result(ctx, config, issuer, kind), kind === "denied" ? 200 : 400);
    },
    userCodeConfirmSource: async (ctx, form, client, deviceInfo, userCode) => {
      if (client.clientId !== CLI_CLIENT_ID)
        return render(ctx, result(ctx, config, issuer, "failed"), 400);
      const session = await approver(db, config, ctx.req);
      const from = returnTo(ctx, issuer);
      if (!session) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer, userCode, "login", from));
        return;
      }
      const info = deviceInfo as DeviceInfo;
      // A re-verification needs a browser verified within the last five minutes first.
      if (info.stepUp === true && !isRecentSignIn(session.verifiedAt)) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer, userCode, "reauth", from));
        return;
      }
      const { action, xsrf } = formParts(form);
      render(ctx, (nonce) =>
        cliConfirmPage({
          action,
          approve: { xsrf, user_code: userCode, confirm: "yes" },
          deny: { xsrf, user_code: userCode, abort: "yes" },
          userCode,
          nonce,
          stepUp: info.stepUp === true,
          deviceName: sanitizeDeviceName(info.name),
          ipAddress: typeof info.ip === "string" ? info.ip : null,
          requestedAt: typeof info.requestedAt === "number" ? new Date(info.requestedAt) : null,
          username: session.user.username,
          ...(isMatchNumber(info.match) && { matchChoices: matchChoices(info.match) }),
        }),
      );
    },
    successSource: (ctx) => {
      const info = ctx.oidc.entities.DeviceCode?.deviceInfo as DeviceInfo | undefined;
      render(ctx, result(ctx, config, issuer, "success", sanitizeDeviceName(info?.name)));
    },
  };
}

/**
 * Wraps the verification page: requires a Keyway sign-in before showing it, keeps the prefilled
 * code out of oidc-provider's auto-submitting form, admits only same-origin form posts and
 * limits code entry per address and per browser session.
 */
export function useCliDeviceFlow(provider: Provider, config: Config, db: Db, issuer: string) {
  const perAddress = LIMITS.cliDeviceAddress;
  const perSession = LIMITS.cliDeviceSession;
  provider.on("device_authorization.success", (ctx, body: Record<string, unknown>) => {
    body.interval = CLI_POLL_INTERVAL_SECONDS;
    const code = ctx.oidc.entities.DeviceCode;
    const info = code?.deviceInfo as DeviceInfo | undefined;
    const match = info?.match;
    const hint = loginHint(ctx.oidc.params?.login_hint);
    if (ctx.oidc.client?.clientId !== CLI_CLIENT_ID || !isMatchNumber(match) || hint === null)
      return;
    body[MATCH_RESPONSE_PARAM] = match;
    // After the response, and silent: nobody learns whether the hint named an account.
    const userCode = typeof body.user_code === "string" ? body.user_code : "";
    void promptLoginApproval(db, {
      hint,
      userCode,
      deviceName: sanitizeDeviceName(info?.name),
    }).catch(() => process.stderr.write("CLI sign-in prompt failed.\n"));
  });
  provider.use(async (ctx, next) => {
    if (ctx.path !== DEVICE_VERIFICATION_PATH) return next();
    ctx.set("Cache-Control", "no-store");
    if (ctx.method === "GET") {
      const raw = ctx.query.user_code;
      const userCode = typeof raw === "string" && USER_CODE.test(raw) ? raw : undefined;
      const from: ReturnTo = ctx.query.from === "devices" ? "devices" : "apps";
      ctx.querystring = "";
      const secure = new URL(issuer).protocol === "https:" ? "; Secure" : "";
      ctx.append(
        "Set-Cookie",
        `${fromCookieName(issuer)}=${from === "devices" ? "devices" : ""}; Path=${DEVICE_VERIFICATION_PATH}; Max-Age=${from === "devices" ? CLI_DEVICE_CODE_SECONDS : 0}; HttpOnly; SameSite=Lax${secure}`,
      );
      if (!(await approver(db, config, ctx.req))) {
        ctx.status = 303;
        ctx.set("Cache-Control", "no-store");
        ctx.redirect(loginRedirect(config, issuer, userCode, "login", from));
        return;
      }
      ctx.state.keywayUserCode = userCode;
      return next();
    }
    if (ctx.method === "POST") {
      if (!isSameOriginPost(ctx.req.headers, new URL(issuer).origin))
        return render(ctx, result(ctx, config, issuer, "failed"), 403);
      // Codes are looked up only for a signed-in person, so nobody can probe them anonymously.
      const session = await approver(db, config, ctx.req);
      if (!session) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer, undefined, "login", returnTo(ctx, issuer)));
        return;
      }
      if (
        (await overLimit(db, perAddress, sourceKey(ctx.ip || null))) ||
        (await overLimit(db, perSession, session.id))
      ) {
        ctx.set("Retry-After", "60");
        return render(ctx, result(ctx, config, issuer, "limited"), 429);
      }
      if (!ctx.is("application/x-www-form-urlencoded"))
        return render(ctx, result(ctx, config, issuer, "failed"), 415);
      {
        const form = await readForm(ctx.req);
        if (!form) return render(ctx, result(ctx, config, issuer, "failed"), 413);
        if (
          typeof form.user_code !== "string" ||
          !USER_CODE.test(form.user_code) ||
          Array.isArray(form.confirm) ||
          Array.isArray(form.abort)
        )
          return render(ctx, result(ctx, config, issuer, "failed"), 400);
        await checkMatch(provider, form);
        // oidc-provider reads an already-read body from here.
        (ctx.req as IncomingMessage & { body?: unknown }).body = form;
      }
    }
    return next();
  });
}

/**
 * Number matching on 核准: for a code with a match number, a confirm without the right pick
 * becomes a denial (oidc-provider's `abort`), so the code cannot be tried again.
 */
async function checkMatch(provider: Provider, form: Record<string, string | string[]>) {
  const userCode = form.user_code;
  if (typeof userCode !== "string" || form.confirm === undefined || !USER_CODE.test(userCode))
    return;
  const code = await provider.DeviceCode.findByUserCode(userCode.toUpperCase().replace(/\W/g, ""), {
    ignoreExpiration: true,
  });
  const match = (code?.deviceInfo as DeviceInfo | undefined)?.match;
  if (!isMatchNumber(match)) return;
  if (matchDecision(match, form.match) === "approve") return;
  delete form.confirm;
  form.abort = "yes";
}
