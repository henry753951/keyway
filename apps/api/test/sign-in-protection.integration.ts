import assert from "node:assert/strict";
import { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { signInProtection } from "../src/features/sign-in-protection/protection.ts";
import type { Verify, VerifyResult } from "../src/features/sign-in-protection/turnstile.ts";
import { LIMITS, SIGN_IN_STRICT_DIVISOR } from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import type { Mailer, Message } from "../src/lib/mail.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// Sign-in protection: trusted networks, progressive blocks, 解除, Turnstile on the email step
// only, its 10-minute pass and the known-device cookie, and the fallback when Cloudflare is down.
const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);
const base = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const withTurnstile = {
  ...base,
  TURNSTILE_SITE_KEY: "site-key",
  TURNSTILE_SECRET_KEY: "secret-key",
};
const withoutTurnstile = {
  ...base,
  TURNSTILE_SITE_KEY: undefined,
  TURNSTILE_SECRET_KEY: undefined,
};
// Each case gets addresses no other case uses.
let next = 1;
const untrusted = () => `198.51.100.${next++}`;
const office = () => `192.0.2.${next++}`;
const OFFICE = "192.0.2.0/24";

/**
 * A tiny app around one protection instance: the visitor's address comes from `x-test-ip`
 * (tests have no socket), and `/try` answers what the email step's check decided.
 */
function harness(options: { turnstile?: boolean; verify?: Verify; logs?: unknown[] } = {}) {
  const protection = signInProtection({
    db,
    config: options.turnstile ? withTurnstile : withoutTurnstile,
    clientAddress: (c) => c.req.header("x-test-ip") ?? null,
    ...(options.verify && { verify: options.verify }),
    log: (event) => options.logs?.push(event),
  });
  const app = new Hono();
  app.post("/try", async (c) => c.json(await protection.requireHumanCheck(c, "sign_in")));
  app.get("/challenge", async (c) => c.json({ siteKey: await protection.challengeFor(c) }));
  const attempt = async (ip: string, token?: string) =>
    (await (
      await app.request("/try", {
        method: "POST",
        headers: { "x-test-ip": ip, ...(token ? { "x-keyway-challenge": token } : {}) },
      })
    ).json()) as { ok: boolean; reason?: string; retryAfter?: number; strict?: boolean };
  return { protection, app, attempt };
}

const limit = LIMITS.emailStart.limit;
const clearWindow = (ip: string) => {
  // Deleting the rows is not enough: the process also remembers subjects it saw over a limit.
  forgetKnownLimits(db);
  return db.rateLimitBucket.deleteMany({ where: { key: { endsWith: `:${ip}` } } });
};

try {
  for (const key of ["admin", "member"])
    await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
  await db.trustedNetwork.create({ data: { cidr: OFFICE, label: "辦公室" } });

  // ── A trusted address is never blocked, however busy.
  {
    const { attempt } = harness();
    const ip = office();
    for (let count = 0; count < limit * 3; count++)
      assert.deepEqual(await attempt(ip), { ok: true, strict: false }, `trusted request ${count}`);
    assert.equal(
      await db.signInBlock.count({ where: { subject: ip } }),
      0,
      "a trusted address is never blocked",
    );
  }

  // ── An untrusted address past the limit is blocked for 15 minutes; the block expires.
  {
    const { attempt } = harness();
    const ip = untrusted();
    for (let count = 0; count < limit; count++) assert.equal((await attempt(ip)).ok, true);
    const blocked = await attempt(ip);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "blocked");
    assert.ok(blocked.retryAfter! > 14 * 60 && blocked.retryAfter! <= 15 * 60);
    const row = await db.signInBlock.findFirstOrThrow({ where: { subject: ip } });
    assert.equal(row.level, 1);
    assert.ok(
      await db.auditEvent.findFirst({ where: { action: "sign_in.block", targetId: ip } }),
      "the block is audited",
    );
    // Still blocked, and counted.
    assert.equal((await attempt(ip)).reason, "blocked");
    // Time passes: the block and the window end.
    await db.signInBlock.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await clearWindow(ip);
    assert.equal((await attempt(ip)).ok, true, "an expired block lets the address in again");
    // A second block in a day lasts an hour.
    for (let count = 0; count < limit; count++) await attempt(ip);
    const again = await attempt(ip);
    assert.ok(again.retryAfter! > 59 * 60 && again.retryAfter! <= 60 * 60, "then 1 hour");
  }

  // ── Admin: 解除 lets the address in at once; trusting its network clears its blocks.
  {
    const token = sessionToken();
    const admin = await db.user.create({
      data: {
        username: "sip-admin",
        email: "sip-admin@keyway.test",
        displayName: "管理員",
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: { create: [{ role: { connect: { key: "admin" } } }] },
        sessions: {
          create: {
            tokenHash: sessionDigest(token),
            authMethod: "PASSKEY",
            verifiedAt: new Date(),
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
    const cookie = `${sessionCookieName(base.PUBLIC_ORIGIN)}=${token}`;
    const api = createApp({ db, config: base, mailer: null });
    const call = (path: string, method = "GET", body?: unknown) =>
      api.request(`/api/v1/admin/sign-in-protection${path}`, {
        method,
        headers: { cookie, origin: base.PUBLIC_ORIGIN, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    const { attempt, protection } = harness();
    const ip = untrusted();
    for (let count = 0; count <= limit; count++) await attempt(ip);
    assert.equal((await attempt(ip)).reason, "blocked");

    const overview = (await (await call("")).json()) as {
      turnstile: boolean;
      blocks: { id: string; subject: string; suggestedNetwork: string | null }[];
      networks: { cidr: string }[];
      rules: { name: string; limit: string }[];
    };
    assert.equal(overview.turnstile, false);
    const listed = overview.blocks.find((block) => block.subject === ip);
    assert.ok(listed, "the block is listed");
    assert.equal(listed.suggestedNetwork, `${ip.split(".").slice(0, 3).join(".")}.0/24`);
    assert.ok(overview.networks.some((network) => network.cidr === OFFICE));
    assert.deepEqual(
      overview.rules.map((rule) => rule.name),
      ["emailStart", "emailVerify", "signInAccountFailures"],
    );

    // Members cannot see or change it.
    const memberToken = sessionToken();
    await db.user.create({
      data: {
        username: "sip-member",
        email: "sip-member@keyway.test",
        displayName: "成員",
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: { create: [{ role: { connect: { key: "member" } } }] },
        sessions: {
          create: {
            tokenHash: sessionDigest(memberToken),
            authMethod: "PASSKEY",
            verifiedAt: new Date(),
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
    const asMember = await api.request("/api/v1/admin/sign-in-protection", {
      headers: { cookie: `${sessionCookieName(base.PUBLIC_ORIGIN)}=${memberToken}` },
    });
    assert.equal(asMember.status, 403);

    assert.equal((await call(`/blocks/${listed.id}/clear`, "POST")).status, 200);
    assert.equal((await call(`/blocks/${listed.id}/clear`, "POST")).status, 404, "already clear");
    assert.ok(
      await db.auditEvent.findFirst({
        where: { action: "sign_in.unblock", actorId: admin.id, targetId: ip },
      }),
      "解除 is audited",
    );
    await clearWindow(ip);
    assert.equal((await attempt(ip)).ok, true, "解除 lets the address in at once");

    // Blocked again, then its /24 is trusted: the block ends and limits stop applying.
    for (let count = 0; count <= limit; count++) await attempt(ip);
    assert.equal((await attempt(ip)).reason, "blocked");
    const trusted = await call("/networks", "POST", {
      cidr: listed.suggestedNetwork,
      label: "測試網段",
    });
    assert.equal(trusted.status, 200, await trusted.clone().text());
    assert.equal(
      (await call("/networks", "POST", { cidr: listed.suggestedNetwork, label: "again" })).status,
      409,
    );
    assert.equal(
      (await call("/networks", "POST", { cidr: "0.0.0.0/0", label: "全部" })).status,
      400,
    );
    assert.equal((await call("/networks", "POST", { cidr: "nope", label: "壞" })).status, 400);
    protection.forgetTrusted();
    assert.equal((await attempt(ip)).ok, true, "a trusted network is never blocked");
    assert.equal(
      await db.signInBlock.count({ where: { subject: ip, clearedAt: null } }),
      0,
      "trusting the network cleared its block",
    );
    assert.ok(
      await db.auditEvent.findFirst({
        where: { action: "sign_in.trust_network", actorId: admin.id },
      }),
    );
    const { id } = (await trusted.json()) as { id: string };
    assert.equal((await call(`/networks/${id}/delete`, "POST")).status, 200);
    assert.equal((await call(`/networks/${id}/delete`, "POST")).status, 404);
  }

  // ── Turnstile is off when its keys are not set: no challenge, nothing breaks.
  {
    const { attempt, app } = harness();
    assert.equal((await attempt(untrusted())).ok, true);
    const challenge = (await (
      await app.request("/challenge", { headers: { "x-test-ip": untrusted() } })
    ).json()) as { siteKey: string | null };
    assert.equal(challenge.siteKey, null);
  }

  // ── Turnstile on: a token is needed and bound to the action; trusted networks skip it.
  {
    const asked: string[] = [];
    let answer: VerifyResult = "ok";
    const { attempt, app } = harness({
      turnstile: true,
      verify: async ({ action }) => {
        asked.push(action);
        return answer;
      },
    });
    const ip = untrusted();
    assert.equal((await attempt(ip)).reason, "challenge", "no token: challenge");
    assert.deepEqual(await attempt(ip, "token"), { ok: true, strict: false });
    assert.deepEqual(asked, ["sign_in"], "checked for this action");
    // A passed check covers what follows (a resend) for 10 minutes.
    const passed = await app.request("/try", {
      method: "POST",
      headers: { "x-test-ip": ip, "x-keyway-challenge": "token" },
    });
    const cookie = passed.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.match(cookie, /^keyway_human_dev=/, "a passed check is remembered");
    const again = (await (
      await app.request("/try", { method: "POST", headers: { "x-test-ip": ip, cookie } })
    ).json()) as { ok: boolean };
    assert.equal(again.ok, true, "no new token needed right after a pass");
    assert.equal(asked.length, 2, "and Cloudflare is not asked again");
    // A forged pass is no pass.
    const forged = (await (
      await app.request("/try", {
        method: "POST",
        headers: { "x-test-ip": ip, cookie: `${cookie.slice(0, -2)}xx` },
      })
    ).json()) as { reason?: string };
    assert.equal(forged.reason, "challenge");
    answer = "invalid";
    assert.equal((await attempt(ip, "token")).reason, "challenge");
    assert.equal((await attempt(office())).ok, true, "trusted networks skip the challenge");
    const key = async (address: string) =>
      (
        (await (await app.request("/challenge", { headers: { "x-test-ip": address } })).json()) as {
          siteKey: string | null;
        }
      ).siteKey;
    assert.equal(await key(untrusted()), "site-key");
    assert.equal(await key(office()), null);
  }

  // ── Cloudflare unreachable: the request goes on, under stricter limits, and it is logged.
  {
    const logs: unknown[] = [];
    const { attempt } = harness({ turnstile: true, verify: async () => "unavailable", logs });
    const ip = untrusted();
    const strict = Math.max(1, Math.floor(limit / SIGN_IN_STRICT_DIVISOR));
    for (let count = 0; count < strict; count++)
      assert.deepEqual(await attempt(ip, "token"), { ok: true, strict: true });
    assert.equal((await attempt(ip, "token")).reason, "blocked", "the strict limit applies");
    assert.ok(strict < limit);
    assert.deepEqual((logs[0] as { event: string }).event, "turnstile.unavailable");
  }

  // ── The email sign-in routes: the human check on start only, decoys when blocked, a
  //    per-account wait after wrong codes, and the known-device cookie after signing in.
  {
    // No socket in app.request: every request here is the same visitor ("direct").
    await db.signInBlock.deleteMany({});
    await db.rateLimitBucket.deleteMany({});
    forgetKnownLimits(db);
    const sent: Message[] = [];
    const mailer: Mailer = {
      async send(message) {
        sent.push(message);
      },
    };
    const api = createApp({
      db,
      config: withTurnstile,
      mailer,
      turnstileVerify: async ({ token }) => (token === "good" ? "ok" : "invalid"),
    });
    const post = (path: string, body: object, headers: Record<string, string> = {}) =>
      api.request(`/api/v1/auth/email/${path}`, {
        method: "POST",
        headers: { origin: base.PUBLIC_ORIGIN, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const person = await db.user.create({
      data: {
        username: "sip-person",
        email: "sip-person@keyway.test",
        displayName: "登入者",
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: { create: [{ role: { connect: { key: "member" } } }] },
      },
    });

    const withoutMail = createApp({
      db,
      config: withTurnstile,
      mailer: null,
      turnstileVerify: async ({ token }) => (token === "good" ? "ok" : "invalid"),
    });
    assert.deepEqual(await (await withoutMail.request("/api/v1/auth/email")).json(), {
      enabled: false,
      siteKey: "site-key",
    });
    const startDevice = (token: string) =>
      withoutMail.request("/api/v1/auth/sign-in/start", {
        method: "POST",
        headers: {
          origin: base.PUBLIC_ORIGIN,
          "content-type": "application/json",
          "X-Keyway-Challenge": token,
        },
        body: JSON.stringify({ identity: person.username }),
      });
    assert.equal((await startDevice("")).status, 403);
    assert.equal((await startDevice("good")).status, 200);
    const settings = (await (await api.request("/api/v1/auth/email")).json()) as {
      enabled: boolean;
      siteKey: string | null;
    };
    assert.deepEqual(settings, { enabled: true, siteKey: "site-key" });

    const bare = await post("start", { identity: person.username });
    assert.equal(bare.status, 403);
    assert.deepEqual(await bare.json(), { error: "challenge_required" });
    assert.equal(
      (await post("start", { identity: person.username }, { "x-keyway-challenge": "bad" })).status,
      403,
    );
    assert.equal(sent.length, 0, "no code without a passed check");
    const started = await post(
      "start",
      { identity: person.username },
      { "x-keyway-challenge": "good" },
    );
    assert.equal(started.status, 200);
    assert.equal(sent.length, 1, "the code is sent after the check");
    const pass = started.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.match(pass, /^keyway_human_dev=/);

    // The code step and its wrong answers never ask for the check.
    for (let count = 0; count < LIMITS.signInAccountFailures.limit + 1; count++)
      assert.equal(
        (await post("verify", { identity: "sip-nobody", code: "00000000" })).status,
        401,
        `wrong code ${count}`,
      );
    const waiting = await post("verify", { identity: "sip-nobody", code: "00000000" });
    assert.equal(waiting.status, 429);
    const wait = Number(waiting.headers.get("retry-after"));
    assert.ok(wait > 14 * 60 && wait <= 15 * 60, "the account waits 15 minutes");
    assert.deepEqual(await waiting.json(), { error: "too_many_attempts", retryAfter: wait });
    // A blocked account's start looks the same and sends nothing (the pass covers the resend).
    const decoy = await post("start", { identity: "SIP-Nobody" }, { cookie: pass });
    assert.equal(decoy.status, 200);
    assert.equal(sent.length, 1);

    // Signing in remembers the browser: no check next time.
    const code = /(\d{8})/.exec(sent[0]!.text)?.[1];
    assert.ok(code);
    const signedIn = await post("verify", { identity: person.username, code });
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    const known = signedIn.headers
      .getSetCookie()
      .find((value) => value.startsWith("keyway_known_dev="))
      ?.split(";")[0];
    assert.ok(known, "a signed-in browser is remembered");
    const remembered = (await (
      await api.request("/api/v1/auth/email", { headers: { cookie: known } })
    ).json()) as { siteKey: string | null };
    assert.equal(remembered.siteKey, null, "a known browser needs no check");
    assert.equal(
      (await post("start", { identity: person.username }, { cookie: known })).status,
      200,
    );
  }

  console.log(
    "Sign-in protection: trusted networks, progressive blocks, 解除, Turnstile and its fallback passed",
  );
} finally {
  await db.$disconnect();
}
