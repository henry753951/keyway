import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { importJWK, jwtVerify } from "jose";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { createApp } from "../src/app.ts";
import { createOidcServer } from "../src/idp/oidc.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
// Exercise production HTTPS cookies behind the same trusted TLS-offloading proxy boundary.
const issuer = "https://keyway.example.test";

const redirect = "http://127.0.0.1:5173/auth/callback";
const clientSecret = randomBytes(32).toString("hex");
const clientAuth = `Basic ${Buffer.from(`flow-client:${clientSecret}`).toString("base64")}`;
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { ...privateKey.export({ format: "jwk" }), kid: "local-flow-key" };
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  // Its own dashboard origin on the issuer's host: host-only sessions must share it.
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,

  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  WEBSITE_DIRECTORY_CLIENT_ID: "flow-client",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [key] }),
  OIDC_CLIENTS_JSON: JSON.stringify([
    {
      client_id: "flow-client",
      scope: "openid email profile roles offline_access",
      redirect_uris: [redirect],
      post_logout_redirect_uris: ["http://127.0.0.1:5173/"],
      token_endpoint_auth_method: "client_secret_basic",
      client_secret: clientSecret,
      id_token_signed_response_alg: "ES256",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  ]),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("OIDC flow database must be empty");
if ((await db.application.count()) !== 0 || (await db.oidcArtifact.count()) !== 0)
  throw new Error("OIDC flow database must contain no previous app or token fixtures");
const role = await db.role.upsert({
  where: { key: "member" },
  update: {},
  create: { key: "member", label: "Member" },
});
const editor = await db.role.upsert({
  where: { key: "reviewer" },
  update: {},
  create: { key: "reviewer", label: "Reviewer (a role outside the built-in two)" },
});
const platformAdmin = await db.role.upsert({
  where: { key: "admin" },
  update: {},
  create: { key: "admin", label: "Administrator" },
});
const user = await db.user.create({
  data: {
    username: "flow-user",
    email: "flow@example.test",
    displayName: "OIDC Flow",
    status: "ACTIVE",
    activatedAt: new Date(),
    emailVerifiedAt: new Date(),
    roles: { create: [{ roleId: role.id }, { roleId: platformAdmin.id }] },
  },
});
await db.application.create({
  data: {
    slug: "flow-app",
    name: "Flow app",
    category: "Test",
    type: "OIDC",
    url: redirect,
    oidcClientId: "flow-client",
    enabled: true,
    roles: { create: [{ roleId: role.id }, { roleId: editor.id }] },
  },
});
const centralToken = sessionToken();
await db.session.create({
  data: {
    userId: user.id,
    tokenHash: sessionDigest(centralToken),
    authMethod: "PASSKEY",
    expiresAt: new Date(Date.now() + 600_000),
  },
});
async function startServer() {
  const server = createOidcServer(config, db);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, transportOrigin: "http://127.0.0.1:" + address.port };
}
let { server, transportOrigin } = await startServer();
const cookies = new Map([
  [sessionCookieName(config.PUBLIC_ORIGIN), { value: centralToken, path: "/" }],
]);

async function request(target: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const url = new URL(target);
  assert.equal(url.origin, issuer, "requests stay on the configured issuer");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);
  headers.set(
    "Cookie",
    [...cookies]
      .filter(
        ([, cookie]) =>
          url.pathname === cookie.path ||
          url.pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`),
      )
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
    if (index < 0) continue;
    const name = pair.slice(0, index);
    const path = /;\s*Path=([^;]+)/i.exec(entry)?.[1] ?? "/";
    assert.match(entry, /;\s*Secure(?:;|$)/i, "HTTPS OIDC cookies require Secure");
    assert.match(entry, /;\s*HttpOnly(?:;|$)/i, "OIDC cookies require HttpOnly");
    assert.doesNotMatch(entry, /;\s*Domain=/i, "OIDC cookies stay host-only");
    if (name.startsWith("__Host-"))
      assert.equal(path, "/", "browsers reject __Host- cookies with a scoped path");
    if (/Max-Age=0/i.test(entry)) cookies.delete(name);
    else cookies.set(name, { value: pair.slice(index + 1), path });
  }
  return response;
}

async function authorizationCode(start: string): Promise<string> {
  let current = start;
  for (let step = 0; step < 12; step++) {
    const response = await request(current);
    if ([302, 303].includes(response.status)) {
      const next = new URL(response.headers.get("location") ?? "", current).href;
      if (next.startsWith(redirect)) {
        const code = new URL(next).searchParams.get("code");
        assert.ok(code, "authorization code was not issued");
        return code;
      }
      current = next;
      continue;
    }
    assert.ok(
      !(response.status === 200 && current.includes("/interaction/")),
      "interaction must not render a confirmation page",
    );
    throw new Error(`Authorization step ${step}: ${response.status}`);
  }
  throw new Error("authorization code was not issued");
}

try {
  const discovery = await request(`${issuer}/.well-known/openid-configuration`);
  assert.equal(discovery.status, 200);
  const metadata = (await discovery.json()) as Record<string, string>;
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL(metadata.authorization_endpoint ?? "");
  for (const [name, value] of Object.entries({
    client_id: "flow-client",
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email roles",
    state: "local-flow-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
  }))
    authorize.searchParams.set(name, value);
  const exchangeCode = (code: string, codeVerifier = verifier) =>
    request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: clientAuth },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: codeVerifier,
      }),
    });
  const tokenResponse = await exchangeCode(await authorizationCode(authorize.href));
  const tokens = (await tokenResponse.json()) as Record<string, string>;
  assert.equal(tokenResponse.status, 200, JSON.stringify(tokens));
  assert.ok(tokens.id_token && tokens.access_token && tokens.refresh_token);
  const refresh = () =>
    request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: clientAuth },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token!,
      }),
    });
  const userInfo = (token: string) =>
    request(metadata.userinfo_endpoint ?? "", { headers: { Authorization: `Bearer ${token}` } });
  const { d: _privatePart, ...publicJwk } = key;
  const verified = await jwtVerify(tokens.id_token, await importJWK(publicJwk, "ES256"), {
    issuer,
    audience: "flow-client",
    algorithms: ["ES256"],
  });
  assert.equal(verified.payload.sub, user.id);
  assert.equal("email" in verified.payload, false);
  assert.equal("email_verified" in verified.payload, false);
  const profile = await request(metadata.userinfo_endpoint ?? "", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  assert.equal(profile.status, 200);
  const info = (await profile.json()) as {
    sub: string;
    email: string;
    email_verified: boolean;
    roles: string[];
  };
  assert.equal(info.sub, user.id);
  assert.equal(info.email, user.email);
  assert.equal(info.email_verified, true);
  await db.user.update({
    where: { id: user.id },
    data: { email: "updated-flow@example.test", emailVerifiedAt: new Date() },
  });
  const updatedInfo = (await (await userInfo(tokens.access_token)).json()) as {
    sub: string;
    email: string;
    email_verified: boolean;
  };
  assert.equal(updatedInfo.sub, user.id);
  assert.equal(
    updatedInfo.email,
    "updated-flow@example.test",
    "UserInfo reads the current central verified address",
  );
  assert.equal(updatedInfo.email_verified, true);
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
  assert.equal(
    ((await (await userInfo(tokens.access_token)).json()) as { email_verified: boolean })
      .email_verified,
    false,
  );
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  assert.deepEqual(
    [...info.roles].sort(),
    ["admin", "member"],
    "an app no member owns learns the full role list",
  );
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: platformAdmin.id } });
  const api = createApp({ db, config });
  const denied = await api.request("/api/v1/admin/users", {
    headers: { Cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + centralToken },
  });
  assert.equal(denied.status, 403, "an app role never grants Keyway admin");
  assert.equal((await userInfo(tokens.access_token)).status, 200);
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: role.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: editor.id } });
  assert.deepEqual(
    ((await (await userInfo(tokens.access_token)).json()) as { roles: string[] }).roles,
    ["reviewer"],
  );
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  const renewed = await refresh();
  const renewedTokens = (await renewed.json()) as Record<string, string>;
  assert.equal(renewed.status, 200, JSON.stringify(renewedTokens));
  assert.ok(renewedTokens.access_token, "refresh issues a new access token");
  assert.equal((await userInfo(renewedTokens.access_token!)).status, 200);

  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "disabled accounts lose UserInfo",
  );
  assert.equal((await refresh()).status, 400, "disabled accounts cannot refresh");
  await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: platformAdmin.id } });
  assert.equal((await userInfo(tokens.access_token)).status, 401, "removed roles lose UserInfo");
  assert.equal((await refresh()).status, 400, "removed roles cannot refresh");
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  await db.application.update({ where: { slug: "flow-app" }, data: { enabled: false } });
  assert.equal((await userInfo(tokens.access_token)).status, 401, "disabled apps lose UserInfo");
  await db.application.update({ where: { slug: "flow-app" }, data: { enabled: true } });
  assert.equal((await userInfo(tokens.access_token)).status, 200, "restored access works again");

  await db.session.updateMany({
    where: { tokenHash: sessionDigest(centralToken) },
    data: { revokedAt: new Date() },
  });
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "central logout revokes issued access tokens",
  );
  assert.equal((await refresh()).status, 400, "central logout stops refresh");
  authorize.searchParams.set("state", "after-central-logout");
  let next = authorize.href;
  let returnedToLogin = false;
  for (let step = 0; step < 8; step++) {
    const response = await request(next);
    if (![302, 303].includes(response.status)) break;
    next = new URL(response.headers.get("location") ?? "", next).href;
    assert.ok(!next.startsWith(redirect), "revoked central sessions must not issue new codes");
    if (next.startsWith(`${config.PUBLIC_ORIGIN}/login`)) {
      returnedToLogin = true;
      break;
    }
  }
  assert.ok(returnedToLogin, "revoked central sessions must return to login");

  // Signing in again (e.g. after a role change revoked every session) keeps the browser's
  // OIDC cookie and grant; the reused grant must follow the new central session.
  const reloginToken = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(reloginToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  cookies.set(sessionCookieName(config.PUBLIC_ORIGIN), { value: reloginToken, path: "/" });
  authorize.searchParams.set("state", "after-central-relogin");
  const reloginResponse = await exchangeCode(await authorizationCode(authorize.href));
  const reloginTokens = (await reloginResponse.json()) as Record<string, string>;
  assert.equal(reloginResponse.status, 200, JSON.stringify(reloginTokens));
  assert.equal(
    (await userInfo(reloginTokens.access_token!)).status,
    200,
    "a new central login restores app sign-in with the same browser",
  );
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "tokens of the revoked session stay revoked",
  );

  // RP-initiated logout from the app ends the central session as well ("log out everywhere").
  const endSession = new URL(metadata.end_session_endpoint ?? "");
  endSession.searchParams.set("client_id", "flow-client");
  endSession.searchParams.set("post_logout_redirect_uri", "http://127.0.0.1:5173/");
  const logoutPage = await request(endSession.href);
  assert.equal(logoutPage.status, 200);
  const logoutHtml = await logoutPage.text();
  const nonce = /script-src 'nonce-([^']+)'/.exec(
    logoutPage.headers.get("content-security-policy") ?? "",
  )?.[1];
  assert.ok(nonce && logoutHtml.includes(`nonce="${nonce}"`), "auto-submit runs under its nonce");
  assert.match(
    logoutPage.headers.get("content-security-policy") ?? "",
    /form-action 'self' http:\/\/127\.0\.0\.1:5173;/,
    "the redirect back to the app is allowed after the form POST",
  );
  const action = /<form id="op.logoutForm" method="post" action="([^"]+)"/.exec(logoutHtml)?.[1];
  const xsrf = /name="xsrf" value="([^"]+)"/.exec(logoutHtml)?.[1];
  assert.ok(action && xsrf && logoutHtml.includes('name="logout" value="yes"'));
  const confirmed = await request(new URL(action, issuer).href, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: issuer },
    body: new URLSearchParams({ xsrf, logout: "yes" }),
  });
  assert.equal(confirmed.status, 303);
  assert.equal(confirmed.headers.get("location"), "http://127.0.0.1:5173/");
  assert.ok(
    !cookies.has(sessionCookieName(config.PUBLIC_ORIGIN)),
    "logout clears the central session cookie",
  );
  const ended = await db.session.findUnique({ where: { tokenHash: sessionDigest(reloginToken) } });
  assert.ok(ended?.revokedAt, "logout from an app ends the central session");
  assert.equal(
    (await userInfo(reloginTokens.access_token!)).status,
    401,
    "logout revokes the app's tokens",
  );

  // A new central login and OIDC cookie isolate the replay test from the preceding grant.
  const freshToken = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(freshToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  cookies.clear();
  cookies.set(sessionCookieName(config.PUBLIC_ORIGIN), { value: freshToken, path: "/" });
  authorize.searchParams.set("state", "concurrent-code-exchange");
  const raceCode = await authorizationCode(authorize.href);
  assert.equal((await exchangeCode(raceCode, randomBytes(32).toString("base64url"))).status, 400);
  const exchanges = await Promise.all([exchangeCode(raceCode), exchangeCode(raceCode)]);
  assert.deepEqual(
    exchanges.map((response) => response.status).sort(),
    [200, 400],
    "one authorization code issues tokens only once",
  );
  const rejected = exchanges.find((response) => response.status === 400)!;
  assert.equal((await rejected.json()).error, "invalid_grant");
  const replay = await exchangeCode(raceCode);
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).error, "invalid_grant");

  // Apps owned by a non-administrator see only the roles that admit someone to them.
  // (Replaying a code revokes its grant, so this takes a fresh authorization.)
  authorize.searchParams.set("state", "member-owned-claims");
  const issued = (await (await exchangeCode(await authorizationCode(authorize.href))).json()) as {
    access_token: string;
  };
  const memberRole = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "Member" },
  });
  const owner = await db.user.create({
    data: {
      username: "flow-owner",
      email: "owner@example.test",
      displayName: "Owner",
      status: "ACTIVE",
      activatedAt: new Date(),
      emailVerifiedAt: new Date(),
      roles: { create: [{ roleId: memberRole.id }] },
    },
  });
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.createMany({
    data: [
      { userId: user.id, roleId: role.id },
      { userId: user.id, roleId: editor.id },
    ],
  });
  const claimedRoles = async () =>
    ((await (await userInfo(issued.access_token)).json()) as { roles: string[] }).roles.sort();
  assert.deepEqual(await claimedRoles(), ["member", "reviewer"]);
  const app = await db.application.findUniqueOrThrow({ where: { slug: "flow-app" } });
  await db.applicationRole.deleteMany({ where: { applicationId: app.id, roleId: editor.id } });
  const ownerTeam = await db.role.create({
    data: { key: "team:acdc1234", team: true, label: "Review team" },
  });
  await db.application.update({ where: { id: app.id }, data: { ownerRoleId: ownerTeam.id } });
  assert.deepEqual(await claimedRoles(), ["member"], "team-owned apps only learn admitting roles");
  await db.application.update({ where: { id: app.id }, data: { ownerRoleId: platformAdmin.id } });
  assert.deepEqual(
    await claimedRoles(),
    ["member", "reviewer"],
    "admin-role apps preserve existing role disclosure",
  );
  await db.application.update({
    where: { id: app.id },
    data: { ownerRoleId: null, ownerId: owner.id },
  });
  assert.deepEqual(await claimedRoles(), ["member"], "member-owned apps get admitting roles");
  await db.userRole.create({ data: { userId: owner.id, roleId: platformAdmin.id } });
  assert.deepEqual(
    await claimedRoles(),
    ["member", "reviewer"],
    "administrator-owned apps keep the full list",
  );
  // Linked to an app route (one catalog entry), the client signs people in exactly as before,
  // and a member owner still limits the claims to the admitting roles.
  const routeApp = await db.application.create({
    data: {
      slug: "route-flow",
      ownerId: owner.id,
      name: "Flow route",
      category: "未分類",
      type: "FORWARD_AUTH",
      url: "https://flow.apps.example.test/",
      enabled: true,
      anyAccount: true,
    },
  });
  await db.appRoute.create({
    data: {
      hostnameLabel: "flow",
      upstreamScheme: "http",
      upstreamHost: "10.20.50.20",
      upstreamPort: 3000,
      memberRolesOnly: false,
      sourceAllowlist: [],
      applicationId: routeApp.id,
      ssoApplicationId: app.id,
    },
  });
  assert.deepEqual(
    await claimedRoles(),
    ["member", "reviewer"],
    "a route-linked client keeps its claims",
  );
  await db.userRole.deleteMany({ where: { userId: owner.id, roleId: platformAdmin.id } });
  assert.deepEqual(
    await claimedRoles(),
    ["member"],
    "a route-linked, member-owned client still gets admitting roles",
  );
  await db.appRoute.deleteMany({ where: { applicationId: routeApp.id } });
  await db.application.delete({ where: { id: routeApp.id } });
  // A sign-in app a member registered (not first-party) asks once before it learns who someone
  // is (2026-12-09): name, owner, what it gets; 允許 is remembered, 撤銷 ends its tokens at once.
  const centralCookie = () => {
    const name = sessionCookieName(config.PUBLIC_ORIGIN);
    return `${name}=${cookies.get(name)!.value}`;
  };
  const admin = (path: string, body?: object) =>
    api.request(`/api/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: centralCookie(),
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  // Registering takes an administrator; the person signing in is one only for this.
  await db.userRole.create({ data: { userId: user.id, roleId: platformAdmin.id } });
  const createdApp = await admin("/admin/apps", {
    slug: "member-made",
    name: "Member made",
    category: "Test",
    type: "OIDC",
    url: "http://127.0.0.1:5173/",
    roles: ["member"],
    protocolSettings: {
      type: "OIDC",
      redirectUris: [redirect],
      authMethod: "client_secret_basic",
      signingAlgorithm: "ES256",
      scopes: ["openid", "profile", "email"],
    },
  });
  assert.equal(createdApp.status, 201, await createdApp.clone().text());
  const memberApp = await db.application.findUniqueOrThrow({
    where: { id: ((await createdApp.json()) as { id: string }).id },
  });
  assert.equal((await admin(`/admin/apps/${memberApp.id}/enable`, {})).status, 200);
  const secret = (
    (await (await admin(`/admin/apps/${memberApp.id}/sso/secret`, { version: 1 })).json()) as {
      secret: string;
    }
  ).secret;
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: platformAdmin.id } });
  await db.application.update({
    where: { id: memberApp.id },
    data: { ownerId: owner.id },
  });
  const memberAuthorize = new URL(authorize.href);
  memberAuthorize.searchParams.set("client_id", memberApp.oidcClientId!);
  memberAuthorize.searchParams.set("scope", "openid profile email");
  memberAuthorize.searchParams.set("state", "member-consent");
  const consentStep = async () => {
    let url = memberAuthorize.href;
    for (let step = 0; step < 12; step++) {
      const response = await request(url);
      if (![302, 303].includes(response.status)) {
        assert.equal(response.status, 200);
        return { url, html: await response.text() };
      }
      url = new URL(response.headers.get("location") ?? "", url).href;
      assert.ok(
        !url.startsWith(redirect),
        "a member app does not sign in before the person agrees",
      );
    }
    throw new Error("no consent page");
  };
  const consent = await consentStep();
  assert.match(consent.html, /登入 Member made/);
  assert.match(consent.html, /Owner 建立的應用/);
  assert.match(consent.html, /姓名與帳號名稱/);
  assert.match(consent.html, /<li>Email<\/li>/);
  const decide = (
    { url, html }: { url: string; html: string },
    decision: string,
    origin = issuer,
  ) =>
    request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        decision,
        binding: html.match(/name="binding" value="([a-f0-9]+)"/)?.[1] ?? "",
      }).toString(),
    });
  assert.equal((await decide(consent, "allow", "https://evil.example")).status, 403);
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 0);
  const allowed = await decide(consent, "allow");
  assert.ok([302, 303].includes(allowed.status), String(allowed.status));
  const memberCode = await authorizationCode(
    new URL(allowed.headers.get("location")!, consent.url).href,
  );
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 1);
  const memberTokens = (await (
    await request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${memberApp.oidcClientId}:${secret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: memberCode,
        redirect_uri: redirect,
        code_verifier: verifier,
      }),
    })
  ).json()) as { access_token: string };
  assert.ok(memberTokens.access_token);
  assert.equal((await userInfo(memberTokens.access_token)).status, 200);
  // Asked once: the next sign-in goes straight through.
  memberAuthorize.searchParams.set("state", "member-consent-again");
  await authorizationCode(memberAuthorize.href);
  // 個人資料 › 授權的應用 lists it; 撤銷 ends its access and the next sign-in asks again.
  const listed = (await (await admin("/me/app-consents")).json()) as {
    applicationId: string;
    owner: string;
  }[];
  assert.deepEqual(
    listed.map((row) => [row.applicationId, row.owner]),
    [[memberApp.id, "Owner"]],
  );
  assert.equal((await admin(`/me/app-consents/${memberApp.id}/revoke`, {})).status, 200);
  assert.notEqual((await userInfo(memberTokens.access_token)).status, 200, "revoked: no claims");
  memberAuthorize.searchParams.set("state", "member-consent-third");
  assert.match((await consentStep()).html, /登入 Member made/);
  // 取消 ends the sign-in without remembering anything.
  const declined = await decide(await consentStep(), "deny");
  assert.ok([302, 303].includes(declined.status));
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 0);
  await db.application.update({
    where: { id: memberApp.id },
    data: { ownerId: null, ownerRoleId: ownerTeam.id },
  });
  memberAuthorize.searchParams.set("state", "team-consent");
  const teamConsent = await consentStep();
  assert.match(teamConsent.html, /Review team/);
  const teamAllowed = await decide(teamConsent, "allow");
  assert.ok([302, 303].includes(teamAllowed.status));
  await authorizationCode(new URL(teamAllowed.headers.get("location")!, teamConsent.url).href);
  const consentRow = await db.applicationConsent.findUniqueOrThrow({
    where: { userId_applicationId: { userId: user.id, applicationId: memberApp.id } },
  });
  assert.equal(consentRow.owner, `role:${ownerTeam.id}`);
  const teamList = (await (await admin("/me/app-consents")).json()) as { owner: string }[];
  assert.deepEqual(
    teamList.map((row) => row.owner),
    ["Review team"],
  );
  await db.application.update({
    where: { id: memberApp.id },
    data: { ownerRoleId: null, ownerId: owner.id },
  });
  assert.deepEqual(
    await (await admin("/me/app-consents")).json(),
    [],
    "consent never follows a new owner",
  );
  memberAuthorize.searchParams.set("state", "after-team-transfer");
  assert.match((await consentStep()).html, /Owner 建立的應用/);
  await db.applicationSso.deleteMany({ where: { applicationId: memberApp.id } });
  await db.application.delete({ where: { id: memberApp.id } });
  await db.application.update({ where: { id: app.id }, data: { ownerId: null } });
  await db.user.delete({ where: { id: owner.id } });
  assert.equal("groups" in info, false);
  assert.equal("username" in verified.payload, false);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  // An old client ID and a different application must not combine across bindings.
  config.OIDC_ID_TOKEN_EMAIL_JSON = [
    { applicationId: app.id, clientId: "other-client" },
    { applicationId: memberApp.id, clientId: "flow-client" },
  ];
  ({ server, transportOrigin } = await startServer());
  const stale = await scopedToken();
  assert.equal("email" in stale, false);
  assert.equal("email_verified" in stale, false);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  config.OIDC_ID_TOKEN_EMAIL_JSON = [{ applicationId: app.id, clientId: "flow-client" }];
  config.OIDC_ACCOUNT_MAPPINGS_JSON = [
    {
      clientId: "flow-client",
      applicationId: app.id,
      groupRules: [
        { role: "reviewer", group: "review-team" },
        { role: "team:98765432", group: "private" },
      ],
      accounts: [
        {
          userId: user.id,
          username: "preserved",
        },
      ],
    },
  ];
  ({ server, transportOrigin } = await startServer());
  async function scopedToken() {
    authorize.searchParams.set("state", randomBytes(12).toString("hex"));
    authorize.searchParams.set("scope", "openid profile email roles");
    const response = await exchangeCode(await authorizationCode(authorize.href));
    assert.equal(response.status, 200);
    const { id_token } = (await response.json()) as { id_token: string };
    return (
      await jwtVerify(id_token, await importJWK(publicJwk, "ES256"), {
        issuer,
        audience: "flow-client",
      })
    ).payload;
  }
  const withEmail = await scopedToken();
  assert.equal(withEmail.email, "updated-flow@example.test");
  assert.equal(withEmail.email_verified, true);
  assert.equal("roles" in withEmail, false);
  assert.equal("name" in withEmail, false);
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
  const unverified = await scopedToken();
  assert.equal("email" in unverified, false);
  assert.equal("email_verified" in unverified, false);
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  authorize.searchParams.set("state", "mapped-identity");
  authorize.searchParams.set("scope", "openid profile");
  const mapped = (await (await exchangeCode(await authorizationCode(authorize.href))).json()) as {
    id_token: string;
    access_token: string;
  };
  const { payload } = await jwtVerify(mapped.id_token, await importJWK(publicJwk, "ES256"), {
    issuer,
    audience: "flow-client",
  });
  assert.equal(payload.sub, user.id);
  assert.equal("email" in payload, false);
  assert.equal("email_verified" in payload, false);
  assert.equal(payload.username, "preserved");
  assert.deepEqual(payload.groups, ["review-team"]);
  const current = (await (await userInfo(mapped.access_token)).json()) as {
    preferred_username: string;
  };
  assert.equal(current.preferred_username, "preserved");
  const beforeTransfer = await db.application.findUniqueOrThrow({ where: { id: app.id } });
  assert.equal(beforeTransfer.ownerRoleId, null);
  await db.application.update({ where: { id: app.id }, data: { ownerRoleId: ownerTeam.id } });
  assert.equal(
    (await userInfo(mapped.access_token)).status,
    401,
    "team management disables an existing deployment account mapping",
  );
  await db.application.update({ where: { id: app.id }, data: { ownerRoleId: null } });
  await db.role.delete({ where: { id: ownerTeam.id } });
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: editor.id } });
  const reduced = await userInfo(mapped.access_token);
  assert.equal(reduced.status, 200);
  assert.deepEqual(((await reduced.json()) as { groups: string[] }).groups, []);
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: role.id } });
  assert.equal((await userInfo(mapped.access_token)).status, 401);
  process.stdout.write(
    "OIDC code + PKCE, ID token, UserInfo and refresh verified; central logout, account, role and app revocation deny UserInfo and refresh; concurrent code exchange and replay issue tokens only once.\n",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.oidcArtifact.deleteMany();
  await db.application.deleteMany({ where: { oidcClientId: "flow-client" } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
