import { createPublicKey, verify, type KeyObject } from "node:crypto";

/**
 * Verifies `X-Keyway-Identity` with the published key set, and says why when it does not:
 * the demo shows the reason, a real app would only answer 401.
 */

export type Failure =
  | "missing"
  | "malformed"
  | "unsupported_algorithm"
  | "unknown_key"
  | "keys_unavailable"
  | "bad_signature"
  | "wrong_issuer"
  | "wrong_audience"
  | "expired"
  | "not_yet_valid";

export type Claims = Record<string, unknown> & {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  iat?: unknown;
};

export type Verification =
  | { ok: true; claims: Claims; header: Record<string, unknown> }
  | { ok: false; reason: Failure; claims?: Claims; header?: Record<string, unknown> };

/** Clock difference tolerated between the gateway and this app. */
export const CLOCK_SKEW_SECONDS = 5;

/** The key set, cached; an unknown kid refetches it (no more than every 10 s). */
export class KeySet {
  private readonly url: string;
  private readonly fetcher: typeof fetch;
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;
  private attemptedAt = -Infinity;
  private pending: Promise<void> | null = null;
  constructor(url: string, fetcher: typeof fetch = fetch) {
    this.url = url;
    this.fetcher = fetcher;
  }
  async key(kid: string, now = Date.now()): Promise<KeyObject | "unknown" | "unavailable"> {
    const known = this.keys.get(kid);
    if (known && now - this.fetchedAt < 300_000) return known;
    if (now - this.attemptedAt >= 10_000) await this.refresh(now);
    return this.keys.get(kid) ?? (this.fetchedAt === 0 ? "unavailable" : "unknown");
  }
  private refresh(now: number) {
    this.attemptedAt = now;
    this.pending ??= (async () => {
      try {
        const response = await this.fetcher(this.url, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) return;
        const body = (await response.json()) as { keys?: unknown };
        const keys = new Map<string, KeyObject>();
        for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
          if (!jwk || typeof jwk !== "object") continue;
          const { kty, crv, kid, x, y } = jwk as Record<string, unknown>;
          if (kty !== "EC" || crv !== "P-256" || typeof kid !== "string") continue;
          if (typeof x !== "string" || typeof y !== "string") continue;
          keys.set(kid, createPublicKey({ key: { kty, crv, x, y }, format: "jwk" }));
        }
        this.keys = keys;
        this.fetchedAt = now;
      } catch {
        /* Keep what we had; the next unknown kid tries again. */
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }
}

function segment(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function verifyIdentity(
  token: string | undefined,
  keys: KeySet,
  expected: { issuer: string; audience: string },
  now = Date.now(),
): Promise<Verification> {
  if (!token) return { ok: false, reason: "missing" };
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)))
    return { ok: false, reason: "malformed" };
  const header = segment(parts[0]!);
  const claims = segment(parts[1]!);
  if (!header || !claims) return { ok: false, reason: "malformed" };
  const seen = { header, claims };
  if (header.alg !== "ES256" || typeof header.kid !== "string")
    return { ok: false, reason: "unsupported_algorithm", ...seen };
  const key = await keys.key(header.kid, now);
  if (key === "unavailable") return { ok: false, reason: "keys_unavailable", ...seen };
  if (key === "unknown") return { ok: false, reason: "unknown_key", ...seen };
  const signature = Buffer.from(parts[2]!, "base64url");
  const signed = verify(
    "sha256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    { key, dsaEncoding: "ieee-p1363" },
    signature,
  );
  if (!signed) return { ok: false, reason: "bad_signature", ...seen };
  const seconds = now / 1000;
  if (claims.iss !== expected.issuer) return { ok: false, reason: "wrong_issuer", ...seen };
  if (claims.aud !== expected.audience) return { ok: false, reason: "wrong_audience", ...seen };
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS < seconds)
    return { ok: false, reason: "expired", ...seen };
  if (typeof claims.iat !== "number" || claims.iat - CLOCK_SKEW_SECONDS > seconds)
    return { ok: false, reason: "not_yet_valid", ...seen };
  return { ok: true, claims, header };
}
