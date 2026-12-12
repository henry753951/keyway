import { getConnInfo } from "@hono/node-server/conninfo";
import { isIP } from "node:net";
import type { Context } from "hono";

/** Match the transport peer, never an address supplied by a request header. */
export function isTrustedProxy(
  peer: string | null | undefined,
  trustProxy: boolean,
  trustedProxyIps: readonly string[],
): boolean {
  return Boolean(trustProxy && peer && trustedProxyIps.includes(peer.replace(/^::ffff:/, "")));
}

/**
 * The visitor's address: the socket peer, or the Cloudflare / last forwarded hop only when
 * that peer is an explicitly trusted proxy. Shared by Hono routes and the node:http IdP.
 */
export function visitorAddress(
  peer: string | null | undefined,
  header: (name: string) => string | undefined,
  trustProxy: boolean,
  trustedProxyIps: readonly string[],
): string | null {
  let address = peer?.replace(/^::ffff:/, "") ?? null;
  if (isTrustedProxy(address, trustProxy, trustedProxyIps)) {
    const forwarded =
      header("cf-connecting-ip") ?? header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded && isIP(forwarded)) address = forwarded;
  }
  return address?.replace(/^::ffff:/, "").slice(0, 64) ?? null;
}

/**
 * Device details stored with a session. The IP comes from the socket, or from the first
 * Cloudflare visitor headers only from an explicitly trusted socket peer.
 */
export function clientInfo(
  c: Context,
  trustProxy: boolean,
  trustedProxyIps: readonly string[] = ["127.0.0.1", "::1"],
): { userAgent: string | null; ipAddress: string | null } {
  const userAgent = c.req.header("user-agent")?.slice(0, 512) ?? null;
  let peer: string | null = null;
  try {
    peer = getConnInfo(c).remote.address ?? null;
  } catch {
    // No socket in tests (app.request); forwarded headers remain untrusted.
  }
  const ipAddress = visitorAddress(peer, (name) => c.req.header(name), trustProxy, trustedProxyIps);
  return { userAgent, ipAddress };
}

/** "Chrome · macOS" style label from a User-Agent; good enough to recognise one's devices. */
export function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "裝置資訊未記錄";
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const system = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  return [browser, system].filter(Boolean).join(" · ") || "其他裝置";
}
