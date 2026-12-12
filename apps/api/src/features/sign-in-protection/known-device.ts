import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Config } from "../../lib/config.ts";

type Keys = Pick<Config, "OTP_SECRET" | "PUBLIC_ORIGIN">;

/**
 * Signed first-party cookies that let a browser skip the Turnstile check. They grant nothing
 * else; per-address and per-account limits still apply. Value: `id.expires.mac`, the mac over
 * the purpose, the scope and those two.
 */
function signedCookie(name: string, purpose: string, seconds: number) {
  const cookieName = (origin: string) =>
    origin.startsWith("https:") ? `__Host-keyway_${name}` : `keyway_${name}_dev`;
  const sign = (config: Keys, scope: string, payload: string) =>
    createHmac("sha256", createHmac("sha256", config.OTP_SECRET).update(purpose).digest())
      .update(`${scope}:${payload}`)
      .digest("base64url");
  return {
    has(c: Context, config: Keys, scope = "") {
      const [id, expires, mac] = getCookie(c, cookieName(config.PUBLIC_ORIGIN))?.split(".") ?? [];
      if (!id || !expires || !mac || Number(expires) * 1000 < Date.now()) return false;
      const expected = Buffer.from(sign(config, scope, `${id}.${expires}`));
      const given = Buffer.from(mac);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
    set(c: Context, config: Keys, scope = "") {
      const expires = Math.floor(Date.now() / 1000) + seconds;
      const id = randomBytes(12).toString("base64url");
      setCookie(
        c,
        cookieName(config.PUBLIC_ORIGIN),
        `${id}.${expires}.${sign(config, scope, `${id}.${expires}`)}`,
        {
          path: "/",
          httpOnly: true,
          secure: config.PUBLIC_ORIGIN.startsWith("https:"),
          sameSite: "Lax",
          maxAge: seconds,
        },
      );
    },
  };
}

/** Set after a successful sign-in: no check next time, for 180 days. */
const knownDevice = signedCookie("known", "known-device", 180 * 86_400);
export const isKnownDevice = (c: Context, config: Keys) => knownDevice.has(c, config);
export const rememberDevice = (c: Context, config: Keys) => knownDevice.set(c, config);

/**
 * Set when a check passes: what follows from that sign-in start (a resend) does not ask again
 * for 10 minutes. Bound to the action.
 */
const passed = signedCookie("human", "human-check", 10 * 60);
export const passedRecently = (c: Context, config: Keys, action: string) =>
  passed.has(c, config, action);
export const rememberPassed = (c: Context, config: Keys, action: string) =>
  passed.set(c, config, action);
