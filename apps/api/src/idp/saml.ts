import { isSameOriginPost } from "./same-origin.ts";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { inflateRawSync } from "node:zlib";
import * as saml from "samlify";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import { visitorAddress } from "../lib/device.ts";
import { overLimit, rateLimit, sourceKey } from "../lib/rate-limit.ts";
import { isActiveSession, sessionCookieName, sessionDigest } from "../lib/security.ts";
import {
  acceptableSamlXml,
  MAX_SAML_XML_BYTES,
  SamlValidatorBusy,
  validateSamlXml,
  withValidatorBusySignal,
} from "./saml-validator.ts";
import { continuePage, returnApp, statusPage, type ReturnApp } from "./pages.ts";
import { SamlRequestError, samlFailureReason } from "./sign-in-errors.ts";
import {
  identityProvider,
  privateMaterial,
  serviceProvider,
} from "../features/application-sso/settings.ts";
import { ssoSettingsSchema } from "../features/application-sso/contracts.ts";

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when SAML is enabled`);
  return value;
}

/** Sign-in requests per visitor address per minute; each one may start an XML validator. */
const SSO_REQUESTS_PER_MINUTE = 120;

function page(
  res: ServerResponse,
  status: number,
  html: string,
  formOrigin = "'self'",
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    ...headers,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formOrigin}; base-uri 'none'; frame-ancestors 'none'`,
  });
  res.end(html);
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === name) return value;
  }
  return undefined;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function signedQuery(rawSearch: string): { query: Record<string, string>; octetString: string } {
  const parts = rawSearch.replace(/^\?/, "").split("&");
  const fields = new Map<string, string>();
  for (const part of parts) {
    const separator = part.indexOf("=");
    if (separator < 1) throw new Error("Invalid SAML query field");
    const rawKey = part.slice(0, separator);
    const key = decodeURIComponent(rawKey.replaceAll("+", " "));
    if (["SAMLRequest", "RelayState", "SigAlg", "Signature"].includes(key)) {
      if (rawKey !== key) throw new Error("Encoded SAML query key");
      if (fields.has(key)) throw new Error("Duplicate SAML query field");
      fields.set(key, part);
    }
  }
  if (!fields.has("SAMLRequest") || !fields.has("SigAlg") || !fields.has("Signature"))
    throw new Error("Incomplete SAML signature");
  const octetString = [fields.get("SAMLRequest"), fields.get("RelayState"), fields.get("SigAlg")]
    .filter((value): value is string => Boolean(value))
    .join("&");
  return { query: Object.fromEntries(new URLSearchParams(rawSearch)), octetString };
}

export function createSamlServer(config: Config, db: Db) {
  /** A sign-in error in Keyway's page style, with the same HTTP status as before. */
  const fail = (
    res: ServerResponse,
    status: number,
    message: string,
    headers: Record<string, string> = {},
    app?: ReturnApp,
  ): void =>
    page(
      res,
      status,
      statusPage("無法完成登入", message, config.PUBLIC_ORIGIN, app),
      "'self'",
      headers,
    );
  const ssoPerSource = rateLimit("saml-sso", SSO_REQUESTS_PER_MINUTE, 60_000);
  const issuer = new URL(required(config.SAML_ISSUER, "SAML_ISSUER"));
  if (issuer.pathname !== "/" || issuer.search || issuer.hash)
    throw new Error("SAML issuer must be an origin without a path");
  if (issuer.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(issuer.hostname))
    throw new Error("SAML issuer requires HTTPS");
  saml.setSchemaValidator({ validate: validateSamlXml });
  /** A SAML app's own settings and keys, stored with the application. */
  async function loadProvider(slug: string) {
    const app = await db.application.findUnique({ where: { slug }, include: { sso: true } });
    if (!app?.sso || app.type !== "SAML" || app.sso.revokedAt || !app.sso.signingCertPem)
      return undefined;
    const settings = ssoSettingsSchema.parse(app.sso.settings);
    if (settings.type !== "SAML") return undefined;
    const key = privateMaterial(config, app.sso);
    if (!key) return undefined;
    return {
      entry: { slug, metadata: settings.spMetadata, encrypted: settings.encrypted },
      idp: identityProvider(config, slug, settings, key, app.sso.signingCertPem, app.sso.entityId),
      sp: serviceProvider(settings),
      nameId: settings.nameId,
      version: app.sso.version,
    };
  }

  async function authenticated(req: IncomingMessage) {
    const token = cookie(req, sessionCookieName(config.PUBLIC_ORIGIN));
    if (!token) return null;
    const session = await db.session.findUnique({
      where: { tokenHash: sessionDigest(token) },
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (!isActiveSession(session)) return null;
    return session;
  }

  async function validateRequest(
    rawSearch: string,
    idp: ReturnType<typeof saml.IdentityProvider>,
    sp: ReturnType<typeof saml.ServiceProvider>,
    destination: string,
  ) {
    const { query, octetString } = signedQuery(rawSearch);
    // Decoded exactly as samlify's redirect flow does (it decodeURIComponent's the value
    // again before base64), so this check sees the same bytes its parser will.
    const compressed = Buffer.from(decodeURIComponent(query.SAMLRequest ?? ""), "base64");
    if (compressed.length === 0 || compressed.length > 16_384)
      throw new Error("Invalid request size");
    const xml = inflateRawSync(compressed, { maxOutputLength: MAX_SAML_XML_BYTES });
    if (!acceptableSamlXml(xml)) throw new Error("Unsupported SAML XML encoding or markup");
    const parsed = await withValidatorBusySignal(() =>
      idp.parseLoginRequest(sp, "redirect", { query, octetString }),
    );
    const request = parsed.extract.request;
    const requestId = single(request?.id);
    const issued = single(request?.issueInstant);
    const requestedDestination = single(request?.destination);
    const acs = single(request?.assertionConsumerServiceURL);
    if (
      !requestId ||
      !issued ||
      requestedDestination !== destination ||
      !/^_[A-Za-z0-9_-]{8,}$/.test(requestId)
    )
      throw new SamlRequestError(
        requestId && issued && requestedDestination !== destination ? "destination" : "malformed",
        "Invalid SAML request fields",
      );
    if (parsed.extract.issuer !== sp.entityMeta.getEntityID())
      throw new SamlRequestError("issuer", "Invalid SAML issuer");
    if (Math.abs(Date.now() - Date.parse(issued)) > 300_000)
      throw new SamlRequestError("expired", "Expired SAML request");
    if (acs && acs !== sp.entityMeta.getAssertionConsumerService("post"))
      throw new SamlRequestError("acs", "Unregistered ACS");
    if (parsed.sigAlg !== "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256")
      throw new SamlRequestError("signature", "Unsupported SAML signature algorithm");
    return { parsed, requestId };
  }

  return createServer(async (req, res) => {
    // The app this request is for, once known: a refused request leads back into it.
    let requested: { name: string; url: string } | null = null;
    try {
      const url = new URL(req.url ?? "/", issuer.origin);
      const metadataMatch = /^\/metadata\/([a-z][a-z0-9-]{2,63})$/.exec(url.pathname);
      if (req.method === "GET" && metadataMatch) {
        const item = await loadProvider(metadataMatch[1] ?? "");
        if (!item) return fail(res, 404, "找不到這個應用的登入設定。");
        res.writeHead(200, {
          "content-type": "application/samlmetadata+xml; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
        return res.end(item.idp.getMetadata());
      }
      const match = /^\/sso\/([a-z][a-z0-9-]{2,63})$/.exec(url.pathname);
      if (!match) return fail(res, 404, "找不到這個應用的登入設定。");
      const source = visitorAddress(
        req.socket.remoteAddress,
        (name) => single(req.headers[name]),
        config.TRUST_PROXY,
        config.TRUSTED_PROXY_IPS,
      );
      if (await overLimit(db, ssoPerSource, sourceKey(source)))
        return fail(res, 429, "登入要求太頻繁，請稍候一分鐘再試。", { "retry-after": "60" });
      const slug = match[1] ?? "";
      const item = await loadProvider(slug);
      if (!item) return fail(res, 404, "找不到這個應用的登入設定。");
      const app = await db.application.findUnique({
        where: { slug },
        include: { roles: { include: { role: true } } },
      });
      if (!app || !app.enabled || app.type !== "SAML")
        return fail(res, 403, "這個應用目前未開放單一登入，請聯絡管理員。");
      requested = app;
      let rawSearch: string;
      let requestId: string;
      let relayState: string | undefined;
      if (req.method === "GET") {
        const payload = url.searchParams.get("SAMLRequest");
        if (!payload || url.search.length > 20_000)
          return fail(res, 400, "登入要求無效，請返回原應用重新開始。", {}, returnApp(requested));
        relayState = url.searchParams.get("RelayState") ?? undefined;
        if (relayState && Buffer.byteLength(relayState) > 80)
          return fail(res, 400, "登入要求無效，請返回原應用重新開始。", {}, returnApp(requested));
        rawSearch = url.search;
        const checked = await validateRequest(
          rawSearch,
          item.idp,
          item.sp,
          `${issuer.origin}${url.pathname}`,
        );
        requestId = checked.requestId;
        const requestHash = createHash("sha256").update(rawSearch).digest("hex");
        const existing = await db.samlRequest.findUnique({ where: { requestId } });
        if (
          existing &&
          (existing.requestHash !== requestHash || existing.spSlug !== slug || existing.consumedAt)
        )
          return fail(
            res,
            400,
            "這個登入要求已使用過，請返回原應用重新開始。",
            {},
            returnApp(requested),
          );
        if (!existing)
          await db.samlRequest.create({
            data: {
              requestId,
              spSlug: slug,
              requestHash,
              requestQuery: rawSearch,
              relayState: relayState ?? null,
              expiresAt: new Date(Date.now() + 300_000),
            },
          });
      } else if (req.method === "POST") {
        if (!isSameOriginPost(req.headers, issuer.origin))
          return fail(res, 403, "請求來源不符，請返回原應用重新開始。");
        requestId = url.searchParams.get("requestId") ?? "";
        const row = await db.samlRequest.findUnique({ where: { requestId } });
        if (!row || row.spSlug !== slug || row.consumedAt || row.expiresAt <= new Date())
          return fail(res, 400, "登入要求已過期，請返回原應用重新開始。");
        rawSearch = row.requestQuery;
        relayState = row.relayState ?? undefined;
      } else return fail(res, 405, "不支援的請求方式。");
      const session = await authenticated(req);
      if (!session) {
        const returnTo = `${issuer.origin}${req.url ?? "/"}`;
        res.writeHead(303, {
          location: `${config.PUBLIC_ORIGIN}/login?returnTo=${encodeURIComponent(returnTo)}`,
          "cache-control": "no-store",
        });
        return res.end();
      }
      const roles = new Set(session.user.roles.map((role) => role.role.key));
      if (!app.roles.some((rule) => roles.has(rule.role.key)))
        return fail(
          res,
          403,
          "你的帳號沒有這個應用的使用權限。請聯絡管理員，或回到 Keyway 選擇其他應用。",
        );
      if (req.method === "GET") {
        return page(
          res,
          200,
          continuePage({
            appName: app.name,
            action: `/sso/${slug}?requestId=${encodeURIComponent(requestId)}`,
          }),
        );
      }
      const checked = await validateRequest(
        rawSearch,
        item.idp,
        item.sp,
        `${issuer.origin}/sso/${slug}`,
      );
      if (checked.requestId !== requestId)
        return fail(res, 400, "登入要求不一致，請返回原應用重新開始。");
      const response = await item.idp.createLoginResponse(
        item.sp,
        { extract: checked.parsed.extract },
        "post",
        {
          email:
            item.nameId === "username"
              ? session.user.username
              : item.nameId === "email"
                ? session.user.email
                : session.userId,
        },
        relayState ? { relayState } : {},
      );
      const acs = item.sp.entityMeta.getAssertionConsumerService("post");
      if (typeof acs !== "string") return fail(res, 500, "這個應用的登入設定有誤，請聯絡管理員。");
      const consumed = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`application-sso:${app.id}`}, 0))::text`;
        const current = await tx.application.findUnique({
          where: { id: app.id },
          include: { sso: true },
        });
        if (
          !current?.enabled ||
          !current.sso ||
          current.sso.revokedAt ||
          current.sso.version !== item.version
        )
          return false;
        const claimed = await tx.samlRequest.updateMany({
          where: { requestId, consumedAt: null, expiresAt: { gt: new Date() } },
          data: { consumedAt: new Date() },
        });
        if (claimed.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: session.userId,
            action: "auth.saml",
            targetType: "application",
            targetId: app.id,
            outcome: "success",
          },
        });
        return true;
      });
      if (!consumed)
        return fail(
          res,
          400,
          "這個登入要求已使用過，請返回原應用重新開始。",
          {},
          returnApp(requested),
        );
      return page(
        res,
        200,
        continuePage({
          appName: app.name,
          action: acs,
          hiddenFields: {
            SAMLResponse: response.context,
            ...(relayState ? { RelayState: relayState } : {}),
          },
          note: "登入已完成，按下按鈕把登入結果送回應用。",
        }),
        new URL(acs).origin,
      );
    } catch (error) {
      if (error instanceof SamlValidatorBusy)
        return fail(res, 503, "登入服務暫時忙碌，請稍候再試。", { "retry-after": "5" });
      // The reason when the check knows it, and the way back into the app once the request named one.
      return fail(res, 400, samlFailureReason(error), {}, returnApp(requested));
    }
  });
}
