import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

/**
 * The signed identity an upstream app receives (`X-Keyway-Identity`): a compact ES256 JWS the
 * gateway agent signs from its in-memory access state, bound to the route host. Keyway makes
 * and rotates the key pair, publishes the public half as a JWKS and hands the private half to
 * the agent inside the signed access state, sealed with a key only Keyway and the agent can
 * derive (from the agent token). Pure functions and one small class, shared by both sides.
 */

export const IDENTITY_HEADER = "x-keyway-identity";
export const IDENTITY_ALG = "ES256";
/** Lifetime of one assertion. */
export const IDENTITY_TTL_SECONDS = 60;
/** A cached assertion is reused while at least this much of its lifetime remains. */
export const IDENTITY_REUSE_SECONDS = 30;
export const GATEWAY_KEYS_PATH = "/.well-known/keyway-gateway-keys.json";

export type IdentityJwk = {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  kid: string;
  alg: typeof IDENTITY_ALG;
  use: "sig";
};

/** RFC 7638 thumbprint: the key's id, the same wherever it is computed. */
export function jwkThumbprint(jwk: { crv: string; kty: string; x: string; y: string }): string {
  const members = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return createHash("sha256").update(members).digest("base64url");
}

/** A new P-256 key pair: its public JWK and the private key as PKCS#8 DER. */
export function generateIdentityKey(): { publicJwk: IdentityJwk; privateDer: Buffer } {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const exported = pair.publicKey.export({ format: "jwk" });
  const point = { kty: "EC", crv: "P-256", x: String(exported.x), y: String(exported.y) };
  return {
    publicJwk: {
      kty: "EC",
      crv: "P-256",
      x: point.x,
      y: point.y,
      kid: jwkThumbprint(point),
      alg: IDENTITY_ALG,
      use: "sig",
    },
    privateDer: pair.privateKey.export({ format: "der", type: "pkcs8" }),
  };
}

// ── Sealing the private key for the agent ──────────────────────────────────

const derive = (agentToken: string, purpose: string) =>
  Buffer.from(hkdfSync("sha256", agentToken, "", `keyway-gateway-identity-key/${purpose}`, 32));

/** Which agent token a sealed key belongs to (never the key itself). */
export const sealFingerprint = (agentToken: string) =>
  createHash("sha256").update(derive(agentToken, "fingerprint")).digest("hex");

/** AES-256-GCM over the PKCS#8 key; the kid is authenticated, so a key cannot be relabelled. */
export function sealIdentityKey(privateDer: Buffer, kid: string, agentToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(agentToken, "v1"), iv);
  cipher.setAAD(Buffer.from(kid));
  const body = Buffer.concat([cipher.update(privateDer), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

/** The private key, or null when it was sealed for another token or altered. */
export function unsealIdentityKey(sealed: string, kid: string, agentToken: string) {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 12 + 16 + 32) return null;
    const decipher = createDecipheriv("aes-256-gcm", derive(agentToken, "v1"), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(kid));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const der = Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ]);
    const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    return key.asymmetricKeyDetails?.namedCurve === "prime256v1" ? key : null;
  } catch {
    return null;
  }
}

// ── Claims and headers ─────────────────────────────────────────────────────

/** The parts of an account the gateway passes on. */
export type IdentityUser = {
  id: string;
  username: string;
  email: string;
  roles: string[];
  name?: string | undefined;
  picture?: string | undefined;
};

/** An external person as one app knows them: the per-app subject and their verified email. */
export type IdentityGuest = {
  /** `external:…`, the same for one app and one email, different in every other app. */
  sub: string;
  email: string;
  name?: string | undefined;
};

/**
 * Who a request is from: a member's or an external person's browser session, or an access
 * token (owned or service). `sid` names the session without revealing its cookie.
 */
export type IdentitySubject =
  | { kind: "session"; user: IdentityUser; sid?: string | undefined }
  | { kind: "guest"; guest: IdentityGuest; sid?: string | undefined }
  | { kind: "token"; tokenId: string; owner: IdentityUser | undefined };

export type IdentityClaims = {
  iss: string;
  aud: string;
  /** A member or an external person identified by verified email. */
  kind?: "member" | "external";
  sub?: string;
  preferred_username?: string;
  email?: string;
  email_verified?: true;
  name?: string;
  roles?: string[];
  picture?: string;
  /** The browser session, so an app can end its own session on `session.revoked`. */
  sid?: string;
  token_id?: string;
  token_kind?: "personal" | "service";
  iat: number;
  exp: number;
  jti: string;
};

/**
 * A session's id for apps: derived from the stored hash (both Keyway and the agent can compute
 * it), never reversible into the cookie.
 */
export const sessionSid = (tokenHash: string) =>
  createHash("sha256").update(`keyway-sid/v1${tokenHash}`).digest("base64url").slice(0, 22);

export function identityClaims(
  subject: IdentitySubject,
  context: { issuer: string; audience: string; now: number; jti: string },
): IdentityClaims {
  const iat = Math.floor(context.now / 1000);
  const user =
    subject.kind === "session" ? subject.user : subject.kind === "token" ? subject.owner : null;
  return {
    iss: context.issuer,
    aud: context.audience,
    ...(user && {
      kind: "member" as const,
      sub: user.id,
      preferred_username: user.username,
      email: user.email,
      name: user.name ?? user.username,
      roles: [...user.roles],
      ...(user.picture && { picture: user.picture }),
    }),
    // No roles and no username: an app that ignores `kind` still cannot take a guest for a
    // member. The name is the one the person typed (not verified).
    ...(subject.kind === "guest" && {
      kind: "external" as const,
      sub: subject.guest.sub,
      email: subject.guest.email,
      email_verified: true as const,
      ...(subject.guest.name && { name: subject.guest.name }),
    }),
    ...(subject.kind !== "token" && subject.sid && { sid: subject.sid }),
    ...(subject.kind === "token" && {
      token_id: subject.tokenId,
      token_kind: subject.owner ? "personal" : "service",
    }),
    iat,
    exp: iat + IDENTITY_TTL_SECONDS,
    jti: context.jti,
  };
}

/** The unsigned convenience headers; an app that acts on them must verify the JWS first. */
export function plainIdentityHeaders(user: IdentityUser): Record<string, string> {
  return {
    "x-auth-request-user": user.id,
    "x-auth-request-kind": "member",
    "x-auth-request-email": user.email,
    "x-auth-request-preferred-username": user.username,
    // Header values are bytes; UTF-8 names travel percent-encoded (decodeURIComponent).
    "x-auth-request-name": encodeURIComponent(user.name ?? user.username),
    ...(user.roles.length && { "x-auth-request-groups": user.roles.join(",") }),
    ...(user.picture && { "x-auth-request-picture": new URL(user.picture).href }),
  };
}

/** The same for an external person: their per-app subject, email and (typed) name only. */
export function plainGuestHeaders(guest: IdentityGuest): Record<string, string> {
  return {
    "x-auth-request-user": guest.sub,
    "x-auth-request-kind": "external",
    "x-auth-request-email": guest.email,
    ...(guest.name && { "x-auth-request-name": encodeURIComponent(guest.name) }),
  };
}

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * Signs assertions with one key and reuses each one per (credential, route host) while at least
 * IDENTITY_REUSE_SECONDS remain, so most requests cost a map lookup. A new access state gets a
 * new signer, which drops every cached assertion (roles or names may have changed).
 */
export class IdentitySigner {
  readonly kid: string;
  private readonly key: KeyObject;
  private readonly issuer: string;
  private readonly header: string;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, { jws: string; exp: number }>();
  constructor(key: KeyObject, kid: string, issuer: string, maxEntries = 20_000) {
    this.key = key;
    this.kid = kid;
    this.issuer = new URL(issuer).origin;
    this.header = segment({ alg: IDENTITY_ALG, kid, typ: "JWT" });
    this.maxEntries = maxEntries;
  }
  get size() {
    return this.cache.size;
  }
  /** `credential` names the session or token; the audience is part of the cache key. */
  assertion(credential: string, audience: string, subject: IdentitySubject, now: number): string {
    const cacheKey = `${credential}|${audience}`;
    const hit = this.cache.get(cacheKey);
    if (hit && hit.exp - now / 1000 >= IDENTITY_REUSE_SECONDS) return hit.jws;
    const claims = identityClaims(subject, {
      issuer: this.issuer,
      audience,
      now,
      jti: randomBytes(12).toString("base64url"),
    });
    const input = `${this.header}.${segment(claims)}`;
    const signature = sign("sha256", Buffer.from(input), {
      key: this.key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const jws = `${input}.${signature}`;
    this.cache.delete(cacheKey);
    // Oldest entries go first (Map keeps insertion order; refreshed entries move to the end).
    while (this.cache.size >= this.maxEntries) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(cacheKey, { jws, exp: claims.exp });
    return jws;
  }
}
