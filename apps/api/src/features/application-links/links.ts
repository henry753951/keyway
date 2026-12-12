import { BlockList, isIP } from "node:net";

/** At most this many extra links per app. */
export const MAX_LINKS_PER_APP = 10;

/** LAN addresses where a plain-HTTP link is allowed (lab devices rarely have certificates). */
const lan = new BlockList();
lan.addSubnet("10.0.0.0", 8, "ipv4");
lan.addSubnet("172.16.0.0", 12, "ipv4");
lan.addSubnet("192.168.0.0", 16, "ipv4");
lan.addSubnet("100.64.0.0", 10, "ipv4");
lan.addSubnet("127.0.0.0", 8, "ipv4");
lan.addSubnet("fc00::", 7, "ipv6");
lan.addSubnet("::1", 128, "ipv6");

/** True for localhost and IP literals in private, VPN (CGNAT) or loopback ranges. */
export function isLanHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost") return true;
  const family = isIP(host);
  if (family === 4) return lan.check(host, "ipv4");
  if (family === 6) return lan.check(host, "ipv6");
  return false;
}

/**
 * The stored form of a link address, or null when it is not an acceptable link.
 *
 * Accepts full http(s) URLs and bare addresses ("10.20.1.20:5000", "nas.example.org/files").
 * A bare LAN address becomes http://, anything else https://. Plain HTTP is only allowed for
 * LAN addresses. Other schemes (javascript:, data:, file:, …), credentials and whitespace are
 * refused.
 */
export function normalizeLinkUrl(input: string): string | null {
  const value = input.trim();
  const hasControl = [...value].some((char) => char.charCodeAt(0) < 0x20 || char === "\u007f");
  if (!value || value.length > 2048 || /\s/.test(value) || hasControl) return null;
  let candidate = value;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  // "host:8080" also starts like a scheme; a port is all digits.
  const bare = !scheme || (!value.includes("://") && /^[^:]+:\d+(?:[/?#]|$)/.test(value));
  if (bare) {
    if (value.startsWith("/") || value.startsWith("\\")) return null;
    const host = /^(\[[^\]]+\]|[^:/?#]+)/.exec(value)?.[1] ?? "";
    candidate = `${isLanHost(host) ? "http" : "https"}://${value}`;
  } else if (!/^https?:\/\//i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname || url.username || url.password) return null;
  if (url.protocol === "http:" && !isLanHost(url.hostname)) return null;
  // A single label like "nas" would resolve differently per network; require a dot or an IP.
  if (!isIP(url.hostname.replace(/^\[|\]$/g, "")) && url.hostname !== "localhost") {
    if (!url.hostname.includes(".")) return null;
  }
  return url.href.length > 2048 ? null : url.href;
}

/**
 * Whether one person sees a link of an app they already see: links without roles follow the
 * app; otherwise the person needs one of the link's roles.
 */
export function linkVisible(linkRoles: readonly string[], callerRoles: readonly string[]): boolean {
  return linkRoles.length === 0 || linkRoles.some((role) => callerRoles.includes(role));
}
