import type { Context } from "hono";
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  LIMITS,
  SIGN_IN_BLOCK_STEPS_MS,
  SIGN_IN_STRICT_DIVISOR,
  type Limit,
  type LimitName,
} from "../../lib/api-policy.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { clientInfo } from "../../lib/device.ts";
import { sourceKey, takeHit } from "../../lib/rate-limit.ts";
import { cidrContains, parseCidr, type Cidr } from "../app-routes/gateway-config.ts";
import { isKnownDevice, passedRecently, rememberDevice, rememberPassed } from "./known-device.ts";
import { siteverify, type TurnstileAction, type Verify } from "./turnstile.ts";

/**
 * Sign-in protection: bots are slowed without locking real people out.
 *
 * - Addresses on a trusted network (an office LAN, a campus, a VPN) never get per-address
 *   limits, blocks or challenges. Per-account limits still apply: they only affect that person.
 * - Other addresses get generous per-address limits (aimed at scripts). Going past one blocks
 *   the address for 15 minutes, then 1 hour, then 24 hours; blocks expire by themselves.
 * - Cloudflare Turnstile, when configured, is checked on the server and bound to the action,
 *   only where someone asks for a sign-in code, and not for trusted networks or browsers that
 *   signed in before (the known-device cookie). If Cloudflare cannot be reached the request
 *   goes on, under stricter per-address limits.
 *
 * The client address is the one `clientInfo` trusts (TRUST_PROXY, TRUSTED_PROXY_IPS).
 */

export const CHALLENGE_HEADER = "X-Keyway-Challenge";
const TRUSTED_CACHE_MS = 30_000;

export type Refusal = {
  ok: false;
  /** blocked: a block is in force; challenge: Turnstile needs (another) answer. */
  reason: "blocked" | "challenge";
  retryAfter: number;
};
export type Verdict = { ok: true; strict: boolean } | Refusal;

export type SignInProtection = ReturnType<typeof signInProtection>;

/** The answer when the human check is missing or did not pass; the page asks again. */
export const challengeRequired = (c: Context) =>
  c.json({ error: "challenge_required" as const }, 403);

const strictRule = (rule: Limit): Limit => ({
  ...rule,
  name: `${rule.name}-strict`,
  limit: Math.max(1, Math.floor(rule.limit / SIGN_IN_STRICT_DIVISOR)),
});

const secondsUntil = (date: Date, now = Date.now()) =>
  Math.max(1, Math.ceil((date.getTime() - now) / 1000));

export function signInProtection({
  db,
  config,
  verify = siteverify,
  log = (event: Record<string, unknown>) => console.warn(JSON.stringify(event)),
  clientAddress = (c: Context) =>
    clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress,
}: {
  db: Db;
  config: Config;
  /** Cloudflare's siteverify; tests pass a fake. */
  verify?: Verify;
  log?: (event: Record<string, unknown>) => void;
  /** The visitor's address; tests (which have no socket) pass their own. */
  clientAddress?: (c: Context) => string | null;
}) {
  /** The raw visitor address (for trust) and its limiter key (IPv6 counts per /64). */
  const addressOf = (c: Context) => {
    const ip = clientAddress(c);
    return { ip, key: sourceKey(ip) };
  };
  const turnstile =
    config.TURNSTILE_SITE_KEY && config.TURNSTILE_SECRET_KEY
      ? { siteKey: config.TURNSTILE_SITE_KEY, secret: config.TURNSTILE_SECRET_KEY }
      : null;

  // ── Trusted networks ──────────────────────────────────────────────────────────────────
  let trusted: { at: number; networks: { cidr: Cidr; label: string }[] } | null = null;
  async function trustedNetworks() {
    if (!trusted || Date.now() - trusted.at > TRUSTED_CACHE_MS) {
      const rows = await db.trustedNetwork.findMany({ orderBy: { createdAt: "asc" } });
      trusted = {
        at: Date.now(),
        networks: rows.flatMap((row) => {
          const cidr = parseCidr(row.cidr);
          return cidr ? [{ cidr, label: row.label }] : [];
        }),
      };
    }
    return trusted.networks;
  }
  /** The trusted network an address is on, if any. */
  async function trustedNetworkOf(ip: string | null) {
    if (!ip) return null;
    return (await trustedNetworks()).find((network) => cidrContains(network.cidr, ip)) ?? null;
  }

  // ── Blocks ────────────────────────────────────────────────────────────────────────────
  async function activeBlock(kind: "IP" | "ACCOUNT", subject: string) {
    const block = await db.signInBlock.findFirst({
      where: { kind, subject, clearedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { expiresAt: "desc" },
    });
    if (block)
      await db.signInBlock.update({
        where: { id: block.id },
        data: { hits: { increment: 1 }, lastSeenAt: new Date() },
      });
    return block;
  }

  /** Blocks a subject that went past `reason`: 15 min, 1 h, then 24 h within a day. */
  async function block(kind: "IP" | "ACCOUNT", subject: string, reason: LimitName, path: string) {
    const now = new Date();
    return db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sign-in-block:${kind}:${subject}`}))`;
      const current = await tx.signInBlock.findFirst({
        where: { kind, subject, clearedAt: null, expiresAt: { gt: now } },
      });
      if (current) return current;
      const earlier = await tx.signInBlock.count({
        where: { kind, subject, firstSeenAt: { gt: new Date(now.getTime() - 86_400_000) } },
      });
      const level = Math.min(earlier + 1, SIGN_IN_BLOCK_STEPS_MS.length);
      const row = await tx.signInBlock.create({
        data: {
          kind,
          subject,
          reason,
          level,
          hits: 1,
          expiresAt: new Date(now.getTime() + SIGN_IN_BLOCK_STEPS_MS[level - 1]!),
        },
      });
      await tx.auditEvent.create({
        data: {
          action: "sign_in.block",
          targetType: kind === "IP" ? "ip" : "account",
          targetId: subject.slice(0, 200),
          outcome: "denied",
          detail: { reason, level, until: row.expiresAt.toISOString(), path: path.slice(0, 200) },
        },
      });
      return row;
    });
  }

  // ── Per-address limits ────────────────────────────────────────────────────────────────
  const over = (rule: Limit, subject: string): Promise<boolean> =>
    // The database is needed for whatever comes next anyway: if it cannot count, go on.
    takeHit(db, rule, subject).then(
      (hit) => hit.over,
      () => false,
    );

  /**
   * Before a sign-in step, ahead of any account lookup (so the answer reveals nothing): the
   * address's block, Turnstile (when `action` is given), then the per-address limit `rule`.
   */
  async function check(
    c: Context,
    input: { rule: LimitName; action?: TurnstileAction },
  ): Promise<Verdict> {
    const { ip, key } = addressOf(c);
    // Never limited, blocked or challenged.
    if (await trustedNetworkOf(ip)) return { ok: true, strict: false };

    const blocked = await activeBlock("IP", key);
    if (blocked)
      return { ok: false, reason: "blocked", retryAfter: secondsUntil(blocked.expiresAt) };

    let strict = false;
    if (
      turnstile &&
      input.action &&
      !isKnownDevice(c, config) &&
      !passedRecently(c, config, input.action)
    ) {
      const token = c.req.header(CHALLENGE_HEADER);
      if (!token) return { ok: false, reason: "challenge", retryAfter: 1 };
      const result = await verify({ secret: turnstile.secret, token, ip, action: input.action });
      if (result === "invalid") return { ok: false, reason: "challenge", retryAfter: 1 };
      if (result === "ok") rememberPassed(c, config, input.action);
      if (result === "unavailable") {
        strict = true;
        log({ event: "turnstile.unavailable", action: input.action, path: c.req.path });
      }
    }

    const rule = LIMITS[input.rule];
    if (await over(strict ? strictRule(rule) : rule, key)) {
      const row = await block("IP", key, input.rule, c.req.path);
      return { ok: false, reason: "blocked", retryAfter: secondsUntil(row.expiresAt) };
    }
    return { ok: true, strict };
  }

  /**
   * The one human check of a sign-in start (the email step): the address's block, Turnstile
   * (token in `X-Keyway-Challenge`), then the per-address limit. Call it before looking the
   * account up. `challenge` → answer `challengeRequired(c)`; `blocked` → answer as if it went
   * through (send nothing), so nothing is revealed.
   */
  const requireHumanCheck = (
    c: Context,
    action: TurnstileAction = "sign_in",
    rule: LimitName = "emailStart",
  ) => check(c, { rule, action });

  /** A typed email or username, as accounts are keyed (whether or not one exists). */
  const accountKey = (identity: string) => identity.trim().toLowerCase().slice(0, 320);

  /** Seconds this account must still wait, or null. */
  async function accountBlocked(identity: string) {
    const row = await activeBlock("ACCOUNT", accountKey(identity));
    return row ? secondsUntil(row.expiresAt) : null;
  }

  /** A wrong code for this account; past the limit the account waits (only that person). */
  async function accountFailure(c: Context, identity: string) {
    const subject = accountKey(identity);
    if (await over(LIMITS.signInAccountFailures, subject))
      await block("ACCOUNT", subject, "signInAccountFailures", c.req.path);
  }

  /** The site key a sign-in page should use, or null (off, trusted network or known device). */
  async function challengeFor(c: Context) {
    if (!turnstile || isKnownDevice(c, config)) return null;
    return (await trustedNetworkOf(addressOf(c).ip)) ? null : turnstile.siteKey;
  }

  return {
    enabled: turnstile !== null,
    check,
    requireHumanCheck,
    accountBlocked,
    accountFailure,
    rememberDevice: (c: Context) => rememberDevice(c, config),
    challengeFor,
    trustedNetworkOf,
    /** After the trusted list changes. */
    forgetTrusted: () => {
      trusted = null;
    },
  };
}
