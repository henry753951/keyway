import { testDatabaseUrl } from "./test-database.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { centralSessionBindings, createOidcProvider, createOidcServer } from "../src/idp/oidc.ts";
import { createAccessTokenResolver } from "../src/features/cli-access/tokens.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = testDatabaseUrl();
const issuer = "https://keyway.example.test";
const portalResource = `${issuer}/api`;
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { ...privateKey.export({ format: "jwk" }), kid: "cli-flow-key" };
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  OTP_SECRET: randomBytes(32).toString("hex"),
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [key] }),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0 || (await db.oidcArtifact.count()) !== 0)
  throw new Error("CLI flow database must be empty");
const provider = createOidcProvider(config, db);
const server = createOidcServer(config, db, provider);
const api = createApp({
  db,
  config,
  resolveAccessToken: createAccessTokenResolver(
    provider,
    db,
    config,
    centralSessionBindings(config, db),
  ),
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const transportOrigin = "http://127.0.0.1:" + address.port;

const roles = Object.fromEntries(
  await Promise.all(
    ["member", "admin"].map(async (roleKey) => [
      roleKey,
      await db.role.upsert({
        where: { key: roleKey },
        update: {},
        create: { key: roleKey, label: roleKey },
      }),
    ]),
  ),
) as Record<string, { id: string }>;
const user = await db.user.create({
  data: {
    username: "cli-user",
    email: "cli@example.test",
    displayName: "CLI User",
    status: "ACTIVE",
    activatedAt: new Date(),
    emailVerifiedAt: new Date(),
    roles: { create: [{ roleId: roles.member!.id }] },
  },
});
const approvedAt = new Date(Date.now() - 3_600_000);
async function browserSession(options: { recoveryOnly?: boolean } = {}) {
  const token = sessionToken();
  const row = await db.session.create({
    data: {
      strongVerified: true,
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: approvedAt,
      recoveryOnly: options.recoveryOnly ?? false,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { token, id: row.id };
}

type Tokens = { access_token: string; refresh_token: string; id_token: string };
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const jar = new Map<string, { value: string; path: string }>();
async function request(target: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const url = new URL(target);
  assert.equal(url.origin, issuer, "requests stay on the configured issuer");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);
  headers.set(
    "Cookie",
    [...jar]
      .filter(([, cookie]) => url.pathname.startsWith(cookie.path))
      .map(([name, cookie]) => `${name}=${cookie.value}`)
      .join("; "),
  );
  const response = await fetch(`${transportOrigin}${url.pathname}${url.search}`, {
    ...options,
    headers,
    redirect: "manual",
  });
  for (const entry of response.headers.getSetCookie()) {
    const pair = entry.split(";")[0] ?? "";
    const index = pair.indexOf("=");
    const name = pair.slice(0, index);
    if (/Max-Age=0/i.test(entry)) jar.delete(name);
    else
      jar.set(name, {
        value: pair.slice(index + 1),
        path: /;\s*Path=([^;]+)/i.exec(entry)?.[1] ?? "/",
      });
  }
  return response;
}
const form = (body: Record<string, string | string[]>) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(body))
    for (const item of Array.isArray(value) ? value : [value]) params.append(name, item);
  return params;
};
const token = (body: Record<string, string | string[]>) =>
  request(`${issuer}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: "keyway-cli", ...body }),
  });
const refresh = (refreshToken: string, resource?: string) =>
  token({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    ...(resource ? { resource } : {}),
  });
const bearer = (accessToken: string, path = "/api/v1/me", init: RequestInit = {}) =>
  api.request(path, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${accessToken}` },
  });
/** What the confirmation step saw; the browser flow shows 核准 Keyway CLI？ before anything. */
let lastConfirmation = {
  html: "",
  csp: "",
  crossSite: 0,
  sessionsBefore: 0,
  reauth: 0,
  handOver: "",
  handOverCsp: "",
};
type LoginOutcome = {
  status: number;
  tokens: Tokens | null;
  location: string | null;
  authorize: string;
  html?: string;
  verifier?: string;
};
/** The hand-over page's link to the loopback callback (its `data-continue` href). */
const continueHref = (html: string) =>
  (/data-continue href="([^"]+)"/.exec(html)?.[1] ?? "").replaceAll("&amp;", "&");
/**
 * `reauth` stands in for the dashboard's 確認是你本人 (the reauth API renews the browser
 * session's verifiedAt); when given, a redirect to /reauth runs it and follows returnTo.
 */
async function browserLogin(
  deviceName: string,
  decision: "approve" | "deny" = "approve",
  options: {
    maxAge?: string;
    reauth?: () => Promise<void>;
    /** Stop at the loopback callback without redeeming the code (a cancelled CLI). */
    exchange?: boolean;
    /** Reuse an earlier request's link (same PKCE challenge and state). */
    reuse?: string;
  } = {},
): Promise<LoginOutcome> {
  let reauthVisits = 0;
  const loopback = randomInt(20_000, 60_000);
  const redirect = options.reuse
    ? (new URL(options.reuse).searchParams.get("redirect_uri") ?? "")
    : `http://127.0.0.1:${loopback}/callback`;
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(options.reuse ?? `${issuer}/auth`);
  if (!options.reuse) {
    for (const [name, value] of Object.entries({
      client_id: "keyway-cli",
      redirect_uri: redirect,
      response_type: "code",
      scope: "openid profile email roles offline_access",
      state: randomBytes(8).toString("hex"),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      device_name: deviceName,
      ...(options.maxAge === undefined ? {} : { max_age: options.maxAge }),
    }))
      authorize.searchParams.set(name, value);
    authorize.searchParams.append("resource", portalResource);
  }
  let current = authorize.href;
  for (let step = 0; step < 10; step++) {
    let response = await request(current);
    if (response.status === 410)
      return {
        status: 410,
        tokens: null,
        location: null,
        authorize: authorize.href,
        html: await response.text(),
      };
    if (response.status === 200 && new URL(current).pathname.startsWith("/interaction/")) {
      const sessionsBefore = await db.session.count({
        where: { userAgent: { startsWith: "Keyway CLI" } },
      });
      const html = await response.text();
      const decide = (origin: string) =>
        request(current, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin },
          body: form({ decision }),
        });
      const crossSite = (await decide("https://evil.test")).status;
      lastConfirmation = {
        html,
        csp: response.headers.get("content-security-policy") ?? "",
        crossSite,
        sessionsBefore,
        reauth: reauthVisits,
        handOver: "",
        handOverCsp: "",
      };
      response = await decide(issuer);
      if (response.status === 410)
        return {
          status: 410,
          tokens: null,
          location: null,
          authorize: authorize.href,
          html: await response.text(),
        };
    }
    let next = new URL(response.headers.get("location") ?? "", current).href;
    // The last step is the hand-over page, which links on to the loopback callback.
    if (response.status === 200 && new URL(current).pathname.startsWith("/auth/")) {
      lastConfirmation.handOver = await response.text();
      lastConfirmation.handOverCsp = response.headers.get("content-security-policy") ?? "";
      next = continueHref(lastConfirmation.handOver);
    } else if (![302, 303].includes(response.status))
      return { status: response.status, tokens: null, location: null, authorize: authorize.href };
    if (next.startsWith(redirect) && new URL(next).searchParams.get("error"))
      return { status: response.status, tokens: null, location: next, authorize: authorize.href };
    if (next.startsWith(redirect) && options.exchange === false)
      return { status: 200, tokens: null, location: next, authorize: authorize.href, verifier };
    if (next.startsWith(redirect)) {
      const code = new URL(next).searchParams.get("code");
      assert.ok(code);
      const issued = await token({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
      });
      const tokens = (await issued.json()) as Tokens;
      assert.equal(issued.status, 200);
      return { status: 200, tokens, location: null, authorize: authorize.href };
    }
    if (next.startsWith(`${issuer}/reauth?`) && options.reauth) {
      reauthVisits++;
      await options.reauth();
      current = new URL(next).searchParams.get("returnTo") ?? "";
      assert.ok(current.startsWith(`${issuer}/interaction/`), "re-verification returns to it");
      continue;
    }
    if (
      !next.startsWith(issuer) ||
      next.startsWith(`${issuer}/login`) ||
      next.startsWith(`${issuer}/reauth`)
    )
      return { status: response.status, tokens: null, location: next, authorize: authorize.href };
    current = next;
  }
  throw new Error("no authorization code");
}

async function deviceAuthorization(deviceName: string, extra: Record<string, string> = {}) {
  const response = await request(`${issuer}/device/auth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Forwarded-For": "203.0.113.7",
    },
    body: form({
      client_id: "keyway-cli",
      scope: "openid profile email roles offline_access",
      resource: portalResource,
      device_name: deviceName,
      ...extra,
    }),
  });
  const body = (await response.json()) as Record<string, string | number>;
  assert.equal(response.status, 200);
  return body as {
    device_code: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete: string;
    expires_in: number;
    interval: number;
  };
}
/** The confirmation page's anti-forgery value and code (shared by its two forms). */
const fields = (html: string) => ({
  xsrf: /name="xsrf" value="([^"]+)"/.exec(html)?.[1] ?? "",
  user_code: /name="user_code" value="([^"]+)"/.exec(html)?.[1] ?? "",
});
const post = (path: string, body: Record<string, string>, forwardedFor?: string) =>
  request(`${issuer}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: issuer,
      // Separate addresses keep the extra code entries below under the per-address limit.
      ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
    },
    body: form(body),
  });

try {
  // Discovery and the CLI bootstrap document.
  const discovery = (await (
    await request(`${issuer}/.well-known/openid-configuration`)
  ).json()) as Record<string, unknown>;
  assert.equal(discovery.device_authorization_endpoint, `${issuer}/device/auth`);
  assert.equal(discovery.token_endpoint, `${issuer}/token`);
  const cliConfig = await (await api.request("/api/v1/cli/config")).json();
  assert.deepEqual(cliConfig, {
    issuer,
    clientId: "keyway-cli",
    portalResource,
    websiteResource: null,
    websiteApiBase: null,
  });

  // A recovery session cannot approve: the sign-in goes back to the login page.
  const recovery = await browserSession({ recoveryOnly: true });
  jar.set(cookieName, { value: recovery.token, path: "/" });
  const refused = await browserLogin("recovery");
  assert.equal(refused.tokens, null);
  assert.ok(refused.location?.startsWith(`${issuer}/login?returnTo=`), "recovery → login");
  assert.equal(await db.session.count({ where: { userAgent: { startsWith: "Keyway CLI" } } }), 0);

  // Loopback browser login on a random port creates its own CLI session.
  const browser = await browserSession();
  jar.clear();
  jar.set(cookieName, { value: browser.token, path: "/" });
  // 拒絕 ends the request with access_denied at the loopback and creates nothing.
  const cliSessions = () =>
    db.session.count({ where: { userAgent: { startsWith: "Keyway CLI" } } });
  const authorizations = () => db.auditEvent.count({ where: { action: "cli.authorize" } });
  const deniedLogin = await browserLogin("denied laptop", "deny");
  assert.equal(new URL(deniedLogin.location!).searchParams.get("error"), "access_denied");
  assert.equal(await cliSessions(), 0);
  assert.equal(lastConfirmation.crossSite, 403, "cross-origin 拒絕 is rejected");
  // 拒絕 shows a Keyway page that still hands the result to the CLI.
  assert.match(lastConfirmation.handOver, /已拒絕/);
  assert.match(lastConfirmation.handOver, /終端機已關閉的話，可以直接關閉這個頁面。/);
  // The same link cannot be decided twice.
  const deniedAgain = await browserLogin("denied laptop", "approve", {
    reuse: deniedLogin.authorize,
  });
  assert.equal(deniedAgain.status, 410);
  assert.match(deniedAgain.html!, /這個登入連結已用過/);
  assert.match(deniedAgain.html!, /keyway auth login/);

  // 核准 alone signs nothing in: a CLI that never redeems its code (cancelled, closed) leaves
  // no session and no device, and its link cannot be approved again.
  const cancelled = await browserLogin("cancelled laptop", "approve", { exchange: false });
  assert.ok(new URL(cancelled.location!).searchParams.get("code"), "the hand-over carries a code");
  for (const text of [
    "已核准",
    "cancelled laptop",
    "data-continue",
    "回到終端機",
    "終端機已關閉的話",
  ])
    assert.ok(lastConfirmation.handOver.includes(text), text);
  assert.match(lastConfirmation.handOverCsp, /script-src 'nonce-[^']+'/);
  assert.match(lastConfirmation.handOver, /<script nonce="[^"]+">/);
  assert.equal(await cliSessions(), 0, "no session before the code is redeemed");
  assert.equal(await authorizations(), 0, "cli.authorize is recorded at activation");
  for (let visit = 0; visit < 2; visit++) {
    const again = await browserLogin("cancelled laptop", "approve", { reuse: cancelled.authorize });
    assert.equal(again.status, 410, "a used link shows 這個登入連結已用過");
  }
  assert.equal(await cliSessions(), 0, "reopening the link adds no device");

  const login = await browserLogin("work\u0007 laptop\u202e");
  assert.equal(lastConfirmation.sessionsBefore, 0, "nothing is created before 核准");
  assert.equal(await authorizations(), 1);
  assert.equal(lastConfirmation.crossSite, 403, "cross-origin 核准 is rejected");
  for (const text of [
    "核准 Keyway CLI？",
    "work laptop",
    "127.0.0.1",
    "cli-user",
    "核准後，這台裝置可透過 CLI 使用你的帳號。只在你自己啟動登入時核准。",
    'name="decision" value="approve"',
    'name="decision" value="deny"',
  ])
    assert.ok(lastConfirmation.html.includes(text), text);
  assert.doesNotMatch(lastConfirmation.html, /<script(?! nonce=)/);
  assert.match(lastConfirmation.csp, /form-action 'self';/);
  const tokens = login.tokens!;
  assert.ok(tokens.refresh_token && tokens.access_token && tokens.id_token);
  const cliSession = await db.session.findFirstOrThrow({
    where: { userAgent: { startsWith: "Keyway CLI" } },
  });
  assert.notEqual(cliSession.id, browser.id);
  assert.equal(cliSession.userAgent, "Keyway CLI (work laptop)");
  assert.equal(cliSession.verifiedAt.getTime(), approvedAt.getTime(), "verifiedAt is copied");
  assert.equal(cliSession.authMethod, "PASSKEY");
  assert.ok(cliSession.expiresAt.getTime() > Date.now() + 29 * 86_400_000);
  assert.equal(cliSession.ipAddress, "127.0.0.1");
  assert.equal((await bearer(tokens.access_token)).status, 401, "aud-less tokens are refused");

  // Per-resource exchanges; the token works only on the Keyway API.
  const portal = (await (await refresh(tokens.refresh_token, portalResource)).json()) as Tokens;
  assert.ok(portal.access_token && portal.refresh_token);
  assert.notEqual(portal.refresh_token, tokens.refresh_token, "refresh tokens rotate");
  const me = await bearer(portal.access_token);
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { id: string }).id, user.id);
  const sessions = (await (
    await bearer(portal.access_token, "/api/v1/me/cli-sessions")
  ).json()) as { items: { id: string; deviceLabel: string; current: boolean }[] };
  const currentCli = await db.cliSession.findUniqueOrThrow({ where: { sessionId: cliSession.id } });
  assert.deepEqual(
    sessions.items.map(({ id, deviceLabel, current }) => ({ id, deviceLabel, current })),
    [{ id: currentCli.id, deviceLabel: "work laptop", current: true }],
  );
  assert.equal(cliSession.acceptsSignInRequests, false);
  assert.equal((await bearer(portal.access_token, "/api/v1/me/sign-in-requests")).status, 403);
  assert.equal((await bearer(portal.access_token, "/api/v1/admin/users")).status, 403);
  await db.userRole.create({ data: { userId: user.id, roleId: roles.admin!.id } });
  const blockedAdmin = await bearer(portal.access_token, "/api/v1/admin/users");
  assert.equal(blockedAdmin.status, 403, "administrator status never expands the CLI allowlist");
  assert.deepEqual(await blockedAdmin.json(), { error: "cli_not_allowed" });
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: roles.admin!.id } });
  assert.equal((await bearer(portal.access_token, "/api/v1/admin/users")).status, 403);

  // Bearer alone decides: a valid cookie never rescues a bad token.
  const invalid = await api.request("/api/v1/me", {
    headers: { authorization: "Bearer not-a-token", cookie: `${cookieName}=${browser.token}` },
  });
  assert.equal(invalid.status, 401);
  assert.deepEqual(await invalid.json(), { error: "invalid_token" });
  assert.equal(invalid.headers.get("www-authenticate"), 'Bearer error="invalid_token"');

  // These operations require a browser even when the CLI token is valid.
  const renameBody = JSON.stringify({ username: "cli-renamed", expectedUsername: "cli-user" });
  const renamed = await bearer(portal.access_token, "/api/v1/me/username", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: renameBody,
  });
  assert.equal(renamed.status, 403);
  assert.deepEqual(await renamed.json(), { error: "cli_not_allowed" });
  const cookieWrite = await api.request("/api/v1/me/username", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${cookieName}=${browser.token}` },
    body: renameBody,
  });
  assert.deepEqual(await cookieWrite.json(), { error: "invalid_origin" });
  for (const path of ["/api/v1/auth/logout", "/api/v1/me/reauth/email/start"]) {
    const rejected = await bearer(portal.access_token, path, { method: "POST" });
    assert.equal(rejected.status, 403, path);
    assert.deepEqual(await rejected.json(), { error: "cli_not_allowed" });
  }

  // Signing the browser out leaves the CLI signed in.
  await db.session.update({ where: { id: browser.id }, data: { revokedAt: new Date() } });
  const afterBrowserLogout = (await (
    await refresh(portal.refresh_token, portalResource)
  ).json()) as Tokens;
  assert.ok(afterBrowserLogout.access_token, "browser logout does not end the CLI");
  assert.equal((await bearer(afterBrowserLogout.access_token)).status, 200);

  // Reusing a rotated refresh token revokes the grant and the CLI session.
  assert.equal((await refresh(portal.refresh_token, portalResource)).status, 400);
  assert.equal((await refresh(afterBrowserLogout.refresh_token, portalResource)).status, 400);
  assert.equal((await bearer(afterBrowserLogout.access_token)).status, 401);
  assert.ok((await db.session.findUniqueOrThrow({ where: { id: cliSession.id } })).revokedAt);

  // Device flow: approve.
  const approver = await browserSession();
  jar.clear();
  jar.set(cookieName, { value: approver.token, path: "/" });
  const device = await deviceAuthorization("build-server");
  assert.equal(device.interval, 5);
  assert.equal(device.expires_in, 600);
  assert.match(device.user_code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(device.verification_uri, `${issuer}/device`);
  const pollDevice = () =>
    token({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: device.device_code,
    });
  assert.equal(
    ((await (await pollDevice()).json()) as { error: string }).error,
    "authorization_pending",
  );
  const anonymous = await fetch(`${transportOrigin}/device?user_code=${device.user_code}`, {
    headers: { "x-forwarded-proto": "https", "x-forwarded-host": new URL(issuer).host },
    redirect: "manual",
  });
  assert.equal(anonymous.status, 303);
  assert.equal(
    anonymous.headers.get("location"),
    `${issuer}/login?returnTo=${encodeURIComponent(`${issuer}/device?user_code=${device.user_code}`)}`,
  );
  // Started from the dashboard's CLI 裝置 page: 回到單一入口 returns there.
  const inputPage = await request(`${device.verification_uri_complete}&from=devices`);
  const inputHtml = await inputPage.text();
  assert.equal(inputPage.status, 200);
  assert.match(inputHtml, /連線裝置/);
  assert.ok(inputHtml.includes(`value="${device.user_code}"`), "code is prefilled");
  assert.doesNotMatch(inputHtml, /<script(?! nonce=)/);
  const xsrf = /name="xsrf" value="([^"]+)"/.exec(inputHtml)?.[1] ?? "";
  const wrong = await post("/device", { xsrf, user_code: "BBBB-BBBB" });
  const wrongHtml = await wrong.text();
  assert.match(wrongHtml, /代碼不正確/);
  // A re-rendered form carries a fresh anti-forgery value.
  const retryXsrf = /name="xsrf" value="([^"]+)"/.exec(wrongHtml)?.[1] ?? "";
  const crossSite = await request(`${issuer}/device`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.test" },
    body: form({ xsrf: retryXsrf, user_code: device.user_code }),
  });
  assert.equal(crossSite.status, 403);
  const confirm = await post("/device", { xsrf: retryXsrf, user_code: device.user_code });
  const confirmHtml = await confirm.text();
  assert.match(confirmHtml, /核准 Keyway CLI？/);
  assert.match(confirmHtml, /build-server/);
  assert.match(confirmHtml, /203\.0\.113\.7/);
  assert.match(confirmHtml, /cli-user/);
  assert.match(confirmHtml, /只在你自己啟動登入時核准/);
  assert.ok(confirmHtml.includes(`<p class="code" aria-label="代碼">${device.user_code}</p>`));
  const approved = await post("/device", { ...fields(confirmHtml), confirm: "yes" });
  let next = new URL(approved.headers.get("location") ?? "", issuer).href;
  let successHtml = "";
  for (let step = 0; step < 6 && next.startsWith(issuer); step++) {
    const response = await request(next);
    if (response.status === 200) {
      successHtml = await response.text();
      break;
    }
    next = new URL(response.headers.get("location") ?? "", next).href;
  }
  assert.match(successHtml, /已核准/);
  assert.match(successHtml, /build-server/);
  // A browser tab may be closed; the installed app gets 回到單一入口 back to 裝置 instead.
  assert.match(successHtml, /<span data-show="tab" hidden>可以關閉這個分頁，回到終端機。/);
  assert.match(
    successHtml,
    /<div class="actions" data-show="app" hidden><a class="btn" href="https:\/\/keyway\.example\.test\/security\/sessions">回到單一入口<\/a>/,
  );
  assert.match(successHtml, /<a class="link" data-show="noapp" href="[^"]+\/security\/sessions">/);
  assert.equal(
    await db.session.count({ where: { userAgent: "Keyway CLI (build-server)" } }),
    0,
    "no device session until the CLI polls",
  );
  // The approved code cannot be entered again.
  const usedInput = await request(device.verification_uri_complete);
  const usedXsrf = /name="xsrf" value="([^"]+)"/.exec(await usedInput.text())?.[1] ?? "";
  const usedCode = await post(
    "/device",
    { xsrf: usedXsrf, user_code: device.user_code },
    "198.51.100.1",
  );
  assert.match(await usedCode.text(), /這個代碼已用過/);
  const deviceTokens = (await (await pollDevice()).json()) as Tokens;
  assert.ok(deviceTokens.refresh_token);
  const deviceSession = await db.session.findFirstOrThrow({
    where: { userAgent: "Keyway CLI (build-server)" },
  });
  assert.equal(deviceSession.ipAddress, "203.0.113.7", "the CLI's address, not the browser's");
  const devicePortal = (await (
    await refresh(deviceTokens.refresh_token, portalResource)
  ).json()) as Tokens;
  assert.equal((await bearer(devicePortal.access_token)).status, 200);

  // Revoking the CLI session (登入裝置) ends its tokens.
  const cliDevice = await db.cliSession.findUniqueOrThrow({
    where: { sessionId: deviceSession.id },
  });
  const revoke = await api.request(`/api/v1/me/cli-sessions/${cliDevice.id}/revoke`, {
    method: "POST",
    headers: { origin: issuer, cookie: `${cookieName}=${approver.token}` },
  });
  assert.equal(revoke.status, 200);
  assert.equal((await bearer(devicePortal.access_token)).status, 401);
  assert.equal((await refresh(devicePortal.refresh_token, portalResource)).status, 400);

  // Device flow: deny.
  const denied = await deviceAuthorization("denied-box");
  const deniedInput = await request(denied.verification_uri_complete);
  const deniedXsrf = /name="xsrf" value="([^"]+)"/.exec(await deniedInput.text())?.[1] ?? "";
  const deniedConfirm = await post("/device", { xsrf: deniedXsrf, user_code: denied.user_code });
  const deniedPage = await post("/device", { ...fields(await deniedConfirm.text()), abort: "yes" });
  const deniedHtml = await deniedPage.text();
  assert.match(deniedHtml, /已拒絕/);
  assert.match(deniedHtml, /href="https:\/\/keyway\.example\.test\/"/, "not from 裝置: 應用列表");
  const deniedAgainInput = await request(denied.verification_uri_complete);
  const deniedAgainXsrf =
    /name="xsrf" value="([^"]+)"/.exec(await deniedAgainInput.text())?.[1] ?? "";
  const deniedAgainPage = await post(
    "/device",
    { xsrf: deniedAgainXsrf, user_code: denied.user_code },
    "198.51.100.2",
  );
  assert.match(await deniedAgainPage.text(), /這個代碼已用過/);
  assert.equal(await db.session.count({ where: { userAgent: "Keyway CLI (denied-box)" } }), 0);
  const deniedPoll = await token({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: denied.device_code,
  });
  assert.equal(((await deniedPoll.json()) as { error: string }).error, "access_denied");

  // Device flow: number matching when the CLI names the account (login_hint).
  // A fresh browser session, so its code entries stay under the per-session limit.
  const matcher = await browserSession();
  jar.set(cookieName, { value: matcher.token, path: "/" });
  const hinted = await deviceAuthorization("match-box", { login_hint: user.email });
  const unknownHint = await deviceAuthorization("match-ghost", {
    login_hint: "nobody@example.test",
  });
  const matchOf = (body: object) => (body as { keyway_match?: unknown }).keyway_match;
  for (const body of [hinted, unknownHint]) {
    assert.equal(typeof matchOf(body), "number");
    assert.ok((matchOf(body) as number) >= 10 && (matchOf(body) as number) <= 99);
  }
  assert.deepEqual(
    Object.keys(hinted).sort(),
    Object.keys(unknownHint).sort(),
    "an unknown account answers the same",
  );
  assert.equal(matchOf(device), undefined, "no hint, no number");
  // The prompt is queued after the response, for the hinted account only.
  let prompts: { url: string }[] = [];
  for (let wait = 0; wait < 50 && !prompts.length; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    prompts = await db.notification.findMany({
      where: { topic: "cli.login_request" },
      select: { url: true },
    });
  }
  assert.deepEqual(prompts, [{ url: "/device" }]);
  const notice = await db.notification.findFirstOrThrow({ where: { topic: "cli.login_request" } });
  assert.equal(notice.recipientId, user.id);
  assert.deepEqual(notice.data, { deviceName: "match-box" });
  assert.ok(!JSON.stringify(notice).includes(hinted.user_code));
  const pickPage = async (userCode: string, address: string) => {
    const input = await request(`${issuer}/device`);
    const inputXsrf = /name="xsrf" value="([^"]+)"/.exec(await input.text())?.[1] ?? "";
    const page = await post("/device", { xsrf: inputXsrf, user_code: userCode }, address);
    const html = await page.text();
    const picks = [...html.matchAll(/name="match" value="(\d{2})"/g)].map((m) => Number(m[1]));
    assert.equal(picks.length, 3, "three numbers to pick from");
    assert.equal(new Set(picks).size, 3);
    assert.doesNotMatch(html, /type="submit">核准<\/button>/);
    return { html, picks };
  };
  // A wrong pick denies the code.
  const ghost = await pickPage(unknownHint.user_code, "198.51.100.3");
  assert.ok(ghost.picks.includes(matchOf(unknownHint) as number));
  const wrongPick = ghost.picks.find((pick) => pick !== matchOf(unknownHint))!;
  const wrongPage = await post(
    "/device",
    { ...fields(ghost.html), confirm: "yes", match: String(wrongPick) },
    "198.51.100.3",
  );
  assert.match(await wrongPage.text(), /已拒絕/);
  const ghostPoll = await token({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: unknownHint.device_code,
  });
  assert.equal(((await ghostPoll.json()) as { error: string }).error, "access_denied");
  // No pick at all is a denial too.
  const bare = await deviceAuthorization("match-bare", { login_hint: user.email });
  const barePage = await pickPage(bare.user_code, "198.51.100.4");
  const bareDenied = await post(
    "/device",
    { ...fields(barePage.html), confirm: "yes" },
    "198.51.100.4",
  );
  assert.match(await bareDenied.text(), /已拒絕/);
  const barePoll = await token({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: bare.device_code,
  });
  assert.equal(((await barePoll.json()) as { error: string }).error, "access_denied");
  // The right pick approves.
  const right = await pickPage(hinted.user_code, "198.51.100.5");
  const rightPage = await post(
    "/device",
    { ...fields(right.html), confirm: "yes", match: String(matchOf(hinted)) },
    "198.51.100.5",
  );
  let rightNext = new URL(rightPage.headers.get("location") ?? "", issuer).href;
  let rightHtml = rightPage.status === 200 ? await rightPage.text() : "";
  for (let step = 0; step < 6 && !rightHtml && rightNext.startsWith(issuer); step++) {
    const response = await request(rightNext);
    if (response.status === 200) rightHtml = await response.text();
    else rightNext = new URL(response.headers.get("location") ?? "", rightNext).href;
  }
  assert.match(rightHtml, /已核准/);
  const rightTokens = (await (
    await token({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: hinted.device_code,
    })
  ).json()) as Tokens;
  assert.ok(rightTokens.refresh_token);
  await db.notification.deleteMany();

  // Device flow: expire.
  const expiring = await deviceAuthorization("late-box");
  await db.$executeRaw`UPDATE "OidcArtifact" SET "expiresAt" = now() - interval '1 second' WHERE "kind" = 'DeviceCode'`;
  const expiredPayload = await provider.DeviceCode.find(expiring.device_code, {
    ignoreExpiration: true,
  });
  assert.ok(expiredPayload);
  expiredPayload.exp = Math.floor(Date.now() / 1000) - 1;
  await expiredPayload.save();
  const expiredInput = await request(expiring.verification_uri_complete);
  const expiredXsrf = /name="xsrf" value="([^"]+)"/.exec(await expiredInput.text())?.[1] ?? "";
  const expiredPage = await post("/device", { xsrf: expiredXsrf, user_code: expiring.user_code });
  assert.match(await expiredPage.text(), /代碼已過期/);
  const expiredPoll = await token({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: expiring.device_code,
  });
  assert.equal(((await expiredPoll.json()) as { error: string }).error, "expired_token");

  // Re-verification (max_age=0): a stale browser goes through 確認是你本人 first, then the
  // confirmation; the CLI session is exactly as fresh as that verification.
  const stepUpBrowser = await browserSession();
  jar.clear();
  jar.set(cookieName, { value: stepUpBrowser.token, path: "/" });
  let reverifiedAt = new Date(0);
  const renew = async () => {
    reverifiedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    await db.session.update({
      where: { id: stepUpBrowser.id },
      data: { verifiedAt: reverifiedAt },
    });
  };
  const notRecent = (await browserLogin("no-step-up")).tokens!;
  assert.equal(lastConfirmation.reauth, 0, "a normal sign-in never asks for re-verification");
  assert.doesNotMatch(lastConfirmation.html, /這次登入需要重新驗證身分/);
  const notRecentPortal = (await (
    await refresh(notRecent.refresh_token, portalResource)
  ).json()) as Tokens;
  const passkeyOptions = (accessToken: string) =>
    bearer(accessToken, "/api/v1/me/passkeys/options", { method: "POST" });
  // Adding a factor always requires a browser session.
  const fromCli = await passkeyOptions(notRecentPortal.access_token);
  assert.equal(fromCli.status, 403);
  assert.deepEqual(await fromCli.json(), { error: "cli_not_allowed" });
  const staleStepUp = await browserLogin("step-up", "approve", { maxAge: "0" });
  assert.equal(staleStepUp.tokens, null);
  assert.ok(staleStepUp.location?.startsWith(`${issuer}/reauth?returnTo=`), "stale → 確認是你本人");
  assert.match(
    new URL(staleStepUp.location!).searchParams.get("returnTo") ?? "",
    /^https:\/\/keyway\.example\.test\/interaction\/[A-Za-z0-9_-]+$/,
  );
  const stepUp = await browserLogin("step-up", "approve", { maxAge: "0", reauth: renew });
  assert.equal(lastConfirmation.reauth, 1, "one re-verification, then the confirmation (no loop)");
  assert.match(lastConfirmation.html, /這次登入需要重新驗證身分/);
  const stepUpSession = await db.session.findFirstOrThrow({
    where: { userAgent: "Keyway CLI (step-up)" },
  });
  assert.equal(stepUpSession.verifiedAt.getTime(), reverifiedAt.getTime());
  const idToken = JSON.parse(
    Buffer.from(stepUp.tokens!.id_token.split(".")[1]!, "base64url").toString(),
  ) as { auth_time: number };
  assert.equal(
    idToken.auth_time,
    reverifiedAt.getTime() / 1000,
    "auth_time is the re-verification",
  );
  const stepUpPortal = (await (
    await refresh(stepUp.tokens!.refresh_token, portalResource)
  ).json()) as Tokens;
  // Re-verification does not turn a CLI token into a browser cookie.
  assert.equal((await bearer(stepUpPortal.access_token)).status, 200);
  const refusedRename = await bearer(stepUpPortal.access_token, "/api/v1/me/username", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: renameBody,
  });
  assert.equal(refusedRename.status, 403);
  assert.deepEqual(await refusedRename.json(), { error: "cli_not_allowed" });
  assert.equal((await passkeyOptions(stepUpPortal.access_token)).status, 403);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).username, "cli-user");
  // A browser verified within five minutes goes straight to the confirmation.
  await browserLogin("fresh-step-up", "approve", { maxAge: "0" });
  assert.equal(lastConfirmation.reauth, 0);
  assert.match(lastConfirmation.html, /這次登入需要重新驗證身分/);
  // Recovery sessions still cannot approve a re-verification.
  const recoveryStepUp = await browserSession({ recoveryOnly: true });
  jar.set(cookieName, { value: recoveryStepUp.token, path: "/" });
  const recoveryRefused = await browserLogin("recovery-step-up", "approve", { maxAge: "0" });
  assert.ok(recoveryRefused.location?.startsWith(`${issuer}/login?returnTo=`));

  // Device flow re-verification: the stale browser is sent through 確認是你本人 and back.
  await db.session.update({
    where: { id: stepUpBrowser.id },
    data: { verifiedAt: new Date(Date.now() - 3_600_000) },
  });
  jar.set(cookieName, { value: stepUpBrowser.token, path: "/" });
  const stepUpDevice = await deviceAuthorization("step-up-box", { max_age: "0" });
  const stepUpInput = await request(stepUpDevice.verification_uri_complete);
  const stepUpXsrf = /name="xsrf" value="([^"]+)"/.exec(await stepUpInput.text())?.[1] ?? "";
  const toReauth = await post("/device", { xsrf: stepUpXsrf, user_code: stepUpDevice.user_code });
  assert.equal(toReauth.status, 303);
  const reauthTarget = new URL(toReauth.headers.get("location") ?? "");
  assert.equal(reauthTarget.pathname, "/reauth");
  assert.equal(
    reauthTarget.searchParams.get("returnTo"),
    `${issuer}/device?user_code=${stepUpDevice.user_code}`,
  );
  await renew();
  const backInput = await request(reauthTarget.searchParams.get("returnTo")!);
  const backHtml = await backInput.text();
  assert.ok(backHtml.includes(`value="${stepUpDevice.user_code}"`));
  const backXsrf = /name="xsrf" value="([^"]+)"/.exec(backHtml)?.[1] ?? "";
  const stepUpConfirm = await post("/device", {
    xsrf: backXsrf,
    user_code: stepUpDevice.user_code,
  });
  const stepUpConfirmHtml = await stepUpConfirm.text();
  assert.match(stepUpConfirmHtml, /這次登入需要重新驗證身分/);
  const stepUpApproved = await post("/device", { ...fields(stepUpConfirmHtml), confirm: "yes" });
  let stepUpNext = new URL(stepUpApproved.headers.get("location") ?? "", issuer).href;
  for (let step = 0; step < 6 && stepUpNext.startsWith(issuer); step++) {
    const response = await request(stepUpNext);
    if (response.status === 200) {
      assert.match(await response.text(), /已核准/);
      break;
    }
    stepUpNext = new URL(response.headers.get("location") ?? "", stepUpNext).href;
  }
  const stepUpDeviceTokens = (await (
    await token({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: stepUpDevice.device_code,
    })
  ).json()) as Tokens;
  assert.ok(stepUpDeviceTokens.refresh_token);
  assert.equal(
    (
      await db.session.findFirstOrThrow({ where: { userAgent: "Keyway CLI (step-up-box)" } })
    ).verifiedAt.getTime(),
    reverifiedAt.getTime(),
  );

  // An approval whose browser signs out before the CLI redeems the code lapses: the code
  // yields invalid_grant and no session.
  const lapsing = await browserSession();
  jar.set(cookieName, { value: lapsing.token, path: "/" });
  const lapsed = await browserLogin("lapsed laptop", "approve", { exchange: false });
  await db.session.update({ where: { id: lapsing.id }, data: { revokedAt: new Date() } });
  const lapsedExchange = await token({
    grant_type: "authorization_code",
    code: new URL(lapsed.location!).searchParams.get("code")!,
    redirect_uri: new URL(lapsed.authorize).searchParams.get("redirect_uri")!,
    code_verifier: lapsed.verifier!,
  });
  assert.equal(lapsedExchange.status, 400);
  assert.equal(((await lapsedExchange.json()) as { error: string }).error, "invalid_grant");
  assert.equal(await db.session.count({ where: { userAgent: "Keyway CLI (lapsed laptop)" } }), 0);

  // Disabling the account ends every CLI token.
  jar.set(cookieName, { value: approver.token, path: "/" });
  const last = (await browserLogin("disabled-check")).tokens!;
  const lastPortal = (await (await refresh(last.refresh_token, portalResource)).json()) as Tokens;
  assert.equal((await bearer(lastPortal.access_token)).status, 200);
  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  assert.equal((await bearer(lastPortal.access_token)).status, 401);
  assert.equal((await refresh(lastPortal.refresh_token, portalResource)).status, 400);
  process.stdout.write(
    "CLI loopback and device flows (sessions only on code redemption, one decision per link, hand-over and result pages), rotation with reuse revocation, separate CLI sessions, Bearer API access verified.\n",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.$disconnect();
}
