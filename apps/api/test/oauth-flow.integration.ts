// GitHub / Discord linking and sign-in against the local test database, with a fake provider.
// Run: scripts/test-integration.sh oauth-flow
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import type { OAuthProvider, ProviderKey, ProviderProfile } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
});
const origin = "http://localhost:5174";
const db = createDb(databaseUrl.href);

// The provider account the next callback returns; the fake checks state like the real one.
let nextProfile: ProviderProfile = { id: "0", username: "none" };
const fakeGitHub: OAuthProvider = {
  key: "github",
  async authorizationUrl(state) {
    return new URL(`https://github.test/authorize?state=${state}`);
  },
  async profileFromCallback(callback, expectedState) {
    if (callback.searchParams.get("state") !== expectedState) throw new Error("state");
    return nextProfile;
  },
};
const app = createApp({
  db,
  config,
  oauthProviders: new Map<ProviderKey, OAuthProvider>([["github", fakeGitHub]]),
});

const sessionCookie = sessionCookieName(config.PUBLIC_ORIGIN);
const suffix = randomUUID().slice(0, 8);
const githubId = `9${Date.now()}`;
const users: string[] = [];

async function member(name: string) {
  const user = await db.user.create({
    data: {
      username: `oauth-${name}-${suffix}`,
      email: `oauth-${name}-${suffix}@example.test`,
      displayName: `OAuth ${name}`,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  users.push(user.id);
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "INVITE",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { user, token };
}

/** POST start, then follow the provider back to the callback, as a browser would. */
async function roundTrip(
  purpose: "login" | "link" | "reauth",
  cookies: Record<string, string>,
  options: { returnTo?: string; tamperState?: boolean; replay?: boolean; popup?: string } = {},
) {
  const cookieHeader = (extra: Record<string, string> = {}) =>
    Object.entries({ ...cookies, ...extra })
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  const start = await app.request("/api/v1/auth/oauth/github/start", {
    method: "POST",
    headers: { origin, "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify({ purpose, returnTo: options.returnTo, popup: options.popup }),
  });
  if (start.status !== 200) return { start, callback: null };
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  const stateCookie = /keyway_oauth=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
  const popupCookie = /keyway_oauth_popup=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")?.[1];
  const call = () =>
    app.request(`/api/v1/auth/oauth/github/callback?code=abc&state=${state}`, {
      headers: {
        cookie: cookieHeader({
          keyway_oauth: options.tamperState ? "forged" : stateCookie,
          ...(popupCookie ? { keyway_oauth_popup: popupCookie } : {}),
        }),
      },
    });
  const callback = await call();
  const replay = options.replay ? await call() : null;
  return { start, callback, replay };
}

const redirect = (response: Response | null | undefined) =>
  new URL(response!.headers.get("location")!);

try {
  const alice = await member("alice");
  const bob = await member("bob");

  // Unlinked GitHub accounts cannot sign in, and the continuation is kept for another try.
  nextProfile = { id: githubId, username: "alice-gh" };
  const unlinked = await roundTrip(
    "login",
    {},
    { returnTo: "http://localhost:3002/interaction/x" },
  );
  assert.equal(redirect(unlinked.callback).searchParams.get("oauth_error"), "not_linked");
  assert.equal(
    redirect(unlinked.callback).searchParams.get("returnTo"),
    "http://localhost:3002/interaction/x",
  );

  // Linking needs a signed-in, recent session.
  const anonymousLink = await roundTrip("link", {});
  assert.equal(anonymousLink.start.status, 401);

  const linked = await roundTrip("link", { [sessionCookie]: alice.token }, { replay: true });
  assert.equal(redirect(linked.callback).pathname, "/security");
  assert.equal(redirect(linked.callback).searchParams.get("linked"), "github");
  const identity = await db.externalIdentity.findFirst({ where: { userId: alice.user.id } });
  assert.equal(identity?.providerUserId, githubId);
  // A state is single use.
  assert.equal(redirect(linked.replay).searchParams.get("oauth_error"), "state");

  // Linking twice is refused before leaving for the provider.
  const again = await roundTrip("link", { [sessionCookie]: alice.token });
  assert.equal(again.start.status, 409);

  // Re-verification with the linked account renews only this session's verification time.
  const aliceSession = { tokenHash: sessionDigest(alice.token) };
  const stale = new Date(Date.now() - 3_600_000);
  await db.session.update({ where: aliceSession, data: { verifiedAt: stale } });
  assert.equal((await roundTrip("reauth", {})).start.status, 401);
  assert.equal((await roundTrip("reauth", { [sessionCookie]: bob.token })).start.status, 409);
  nextProfile = { id: `${githubId}0`, username: "someone-else" };
  const wrong = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "/security/tokens" },
  );
  assert.equal(redirect(wrong.callback).pathname, "/security/tokens");
  assert.equal(redirect(wrong.callback).searchParams.get("oauth_error"), "wrong_account");
  assert.equal(
    (await db.session.findUniqueOrThrow({ where: aliceSession })).verifiedAt.getTime(),
    stale.getTime(),
  );
  nextProfile = { id: githubId, username: "alice-gh" };
  const reauthed = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "/security/tokens" },
  );
  assert.equal(redirect(reauthed.callback).pathname, "/security/tokens");
  assert.equal(redirect(reauthed.callback).searchParams.get("reauthed"), "github");
  assert.ok(
    (await db.session.findUniqueOrThrow({ where: aliceSession })).verifiedAt.getTime() >
      Date.now() - 10_000,
  );
  // Only a dashboard path is a place to come back to.
  const offsite = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "//evil.test/x" },
  );
  assert.equal(redirect(offsite.callback).origin, origin);
  assert.equal(redirect(offsite.callback).pathname, "/");

  // Someone else cannot claim the same GitHub account.
  const taken = await roundTrip("link", { [sessionCookie]: bob.token });
  assert.equal(redirect(taken.callback).searchParams.get("oauth_error"), "identity_taken");

  // A callback without this browser's state cookie is rejected (login CSRF).
  const forged = await roundTrip("login", {}, { tamperState: true });
  assert.equal(redirect(forged.callback).searchParams.get("oauth_error"), "state");

  // The linked account signs in and returns to the waiting app.
  const login = await roundTrip("login", {}, { returnTo: "http://localhost:3002/interaction/y" });
  assert.equal(redirect(login.callback).pathname, "/");
  assert.equal(redirect(login.callback).searchParams.get("signed_in"), "github");
  assert.equal(
    redirect(login.callback).searchParams.get("returnTo"),
    "http://localhost:3002/interaction/y",
  );
  const newSession = new RegExp(`${sessionCookie}=([^;]+)`).exec(
    login.callback!.headers.get("set-cookie") ?? "",
  )?.[1];
  assert.ok(newSession);
  const me = await app.request("/api/v1/me", {
    headers: { cookie: `${sessionCookie}=${newSession}` },
  });
  assert.equal(((await me.json()) as { id: string }).id, alice.user.id);

  // A disabled account cannot sign in through its linked GitHub account.
  await db.user.update({ where: { id: alice.user.id }, data: { status: "DISABLED" } });
  const disabled = await roundTrip("login", {});
  assert.equal(redirect(disabled.callback).searchParams.get("oauth_error"), "not_linked");
  await db.user.update({ where: { id: alice.user.id }, data: { status: "ACTIVE" } });

  // In a popup, the landing page names the opener's attempt; a normal round trip does not.
  const popupNonce = "p0pupN0nce-abcdefghijklmn";
  const popupLogin = await roundTrip("login", {}, { popup: popupNonce });
  assert.equal(redirect(popupLogin.callback).searchParams.get("popup"), popupNonce);
  assert.equal(redirect(popupLogin.callback).searchParams.get("signed_in"), "github");
  assert.equal(redirect(login.callback).searchParams.get("popup"), null);
  const popupForged = await roundTrip("login", {}, { popup: popupNonce, tamperState: true });
  assert.equal(redirect(popupForged.callback).searchParams.get("oauth_error"), "state");
  assert.equal(redirect(popupForged.callback).searchParams.get("popup"), popupNonce);
  const badNonce = await app.request("/api/v1/auth/oauth/github/start", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ purpose: "login", popup: "short" }),
  });
  assert.equal(badNonce.status, 400);

  // Unlinking the only method is refused; with a Passkey too, it removes the link and the
  // provider account can no longer sign in.
  const unlinkRequest = () =>
    app.request("/api/v1/me/identities/github/unlink", {
      method: "POST",
      headers: { origin, cookie: `${sessionCookie}=${alice.token}` },
    });
  assert.equal((await unlinkRequest()).status, 403);
  await db.passkeyCredential.create({
    data: {
      userId: alice.user.id,
      credentialId: `alice-${githubId}`,
      publicKey: new Uint8Array([1, 2, 3]),
      counter: 0,
      transports: ["internal"],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  const unlink = await app.request("/api/v1/me/identities/github/unlink", {
    method: "POST",
    headers: { origin, cookie: `${sessionCookie}=${alice.token}` },
  });
  assert.equal(unlink.status, 200);
  const afterUnlink = await roundTrip("login", {});
  assert.equal(redirect(afterUnlink.callback).searchParams.get("oauth_error"), "not_linked");

  console.log(
    "OAuth flow passed: linking, sign-in, popup, replay, forged state, taken, disabled, unlink",
  );
} finally {
  await db.oAuthState.deleteMany({ where: { createdAt: { gt: new Date(Date.now() - 600_000) } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
