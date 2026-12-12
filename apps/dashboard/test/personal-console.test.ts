import { describe, expect, test } from "bun:test";
import type { AccountSession, MfaStatus, Passkey } from "../src/api/contract";
import { sectionOf } from "../src/app/routes";
import type { AccessToken } from "../src/features/access-tokens/client";
import {
  filterTokens,
  needsAttention,
  normalizeTokenQuery,
  tokenQueryDefaults,
} from "../src/features/access-tokens/filter";
import { tokenMoments } from "../src/features/access-tokens/token-detail";
import { pendingChecks, securityChecks } from "../src/features/account/security-checks";

const NOW = Date.parse("2026-12-02T00:00:00Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

const passkey = { id: "p1" } as Passkey;
const mfa = (patch: Partial<MfaStatus> = {}): MfaStatus => ({
  available: true,
  totpEnabled: true,
  confirmedAt: at(-30),
  recoveryCodesRemaining: 8,
  ...patch,
});
const session = (current: boolean): AccountSession =>
  ({ id: current ? "s1" : "s2", current, expiresAt: at(10) }) as AccountSession;
const token = (patch: Partial<AccessToken> = {}): AccessToken => ({
  id: "6f0a8c2e-1111-4c2d-8e9f-0a1b2c3d4e5f",
  name: "notebook",
  prefix: "hsl_ab12",
  kind: "PERSONAL",
  owner: null,
  routes: [{ id: "r1", name: "Open WebUI", hostname: "chat.apps.example.test" }],
  rateLimit: null,
  expiresAt: at(60),
  revokedAt: null,
  lastUsedAt: at(-1),
  useCount: 3,
  createdAt: at(-10),
  ...patch,
});

describe("personal sections", () => {
  test("tabs of one section share a key, so switching keeps the header mounted", () => {
    expect(sectionOf("/security")).toBe("/security");
    expect(sectionOf("/security/passkeys")).toBe("/security");
    expect(sectionOf("/security/tokens")).toBe("/security");
    expect(sectionOf("/account/nas")).toBe("/account");
    expect(sectionOf("/admin/tokens")).toBe("/admin/tokens");
    expect(sectionOf("/")).toBe("/");
  });
});

describe("帳號安全 › 概覽 checklist", () => {
  test("a missing passkey and authenticator come first, each with its fix", () => {
    const checks = securityChecks({
      passkeys: [],
      mfa: mfa({ totpEnabled: false }),
      sessions: [session(true)],
      now: NOW,
    });
    expect(checks.map((check) => check.id)).toEqual(["passkey", "authenticator", "sessions"]);
    expect(checks[0]?.fix?.action).toEqual({ kind: "add-passkey" });
    expect(checks[1]?.fix?.action).toEqual({
      kind: "open",
      href: "/security/authenticator?setup=1",
    });
    expect(pendingChecks(checks)).toBe(2);
  });

  test("everything in place asks for nothing", () => {
    const checks = securityChecks({
      passkeys: [passkey, { id: "p2" } as Passkey],
      mfa: mfa(),
      identities: [],
      sessions: [session(true)],
      tokens: [token()],
      now: NOW,
    });
    expect(pendingChecks(checks)).toBe(0);
    expect(checks.every((check) => check.state === "done")).toBe(true);
  });

  test("running out of recovery codes and a token about to expire are warnings", () => {
    const expiring = token({ expiresAt: at(5) });
    const checks = securityChecks({
      mfa: mfa({ recoveryCodesRemaining: 2 }),
      tokens: [expiring, token({ id: "other", revokedAt: at(-1), expiresAt: at(2) })],
      now: NOW,
    });
    const recovery = checks.find((check) => check.id === "recovery");
    const tokens = checks.find((check) => check.id === "tokens");
    expect(recovery?.state).toBe("warn");
    expect(tokens?.state).toBe("warn");
    // One token to look at: the fix opens it directly; revoked ones are not counted.
    expect(tokens?.fix?.action).toEqual({
      kind: "open",
      href: `/security/tokens/t/${expiring.id}`,
    });
  });

  test("other signed-in devices and a single way in are worth a look, not a task", () => {
    const checks = securityChecks({
      passkeys: [passkey],
      identities: [],
      sessions: [session(true), session(false)],
      now: NOW,
    });
    expect(checks.find((check) => check.id === "sessions")?.state).toBe("info");
    expect(checks.find((check) => check.id === "fallback")?.state).toBe("info");
    expect(pendingChecks(checks)).toBe(0);
  });

  test("reads that are loading or failed leave their row out", () => {
    expect(securityChecks({ now: NOW })).toEqual([]);
    expect(securityChecks({ mfa: mfa({ available: false }), now: NOW })).toEqual([]);
  });
});

describe("access token list", () => {
  const tokens = [
    token({ id: "a", name: "beta", createdAt: at(-2), lastUsedAt: at(-30) }),
    token({ id: "b", name: "alpha", createdAt: at(-1), lastUsedAt: null }),
    token({ id: "c", name: "gamma", revokedAt: at(-1), createdAt: at(-20) }),
    token({ id: "d", name: "delta", expiresAt: at(3) }),
  ];
  test("filters by state and search, sorted as asked", () => {
    const query = { ...tokenQueryDefaults };
    expect(filterTokens(tokens, query, NOW).map((item) => item.id)).toEqual(["b", "a", "d", "c"]);
    expect(filterTokens(tokens, { ...query, state: "ended" }, NOW).map((item) => item.id)).toEqual([
      "c",
    ]);
    expect(
      filterTokens(tokens, { ...query, state: "attention" }, NOW).map((item) => item.id),
    ).toEqual(["d"]);
    expect(filterTokens(tokens, { ...query, sort: "name" }, NOW).map((item) => item.name)).toEqual([
      "alpha",
      "beta",
      "delta",
      "gamma",
    ]);
    expect(filterTokens(tokens, { ...query, q: "CHAT.apps" }, NOW)).toHaveLength(4);
    expect(filterTokens(tokens, { ...query, q: "gam" }, NOW).map((item) => item.id)).toEqual(["c"]);
  });

  test("a shared URL with unknown values falls back to the defaults", () => {
    expect(normalizeTokenQuery({ q: "x", state: "nope", sort: "?" } as never)).toEqual({
      q: "x",
      state: "all",
      sort: "created",
    });
  });

  test("needs attention: expiring soon or idle, never ended ones", () => {
    expect(needsAttention(token({ expiresAt: at(10) }), NOW)).toBe(true);
    expect(needsAttention(token({ lastUsedAt: at(-120), createdAt: at(-200) }), NOW)).toBe(true);
    expect(needsAttention(token({ revokedAt: at(-1), expiresAt: at(1) }), NOW)).toBe(false);
  });

  test("活動 lists the token's own moments, newest first", () => {
    const moments = tokenMoments(token({ expiresAt: at(30) }), NOW);
    expect(moments.map((moment) => moment.title)).toEqual(["將到期", "最後一次呼叫", "建立"]);
    expect(tokenMoments(token({ revokedAt: at(-2) }), NOW)[0]?.title).toBe("最後一次呼叫");
    expect(tokenMoments(token({ revokedAt: at(-2) }), NOW).map((m) => m.title)).toContain("撤銷");
  });
});
