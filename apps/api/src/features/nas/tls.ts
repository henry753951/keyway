import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP, isIPv4 } from "node:net";
import { Agent } from "node:https";
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from "node:tls";
import { NasError } from "./errors.ts";

/** Every DSM request and certificate probe waits at most this long. */
export const DSM_TIMEOUT_MS = 10_000;

/**
 * How Keyway trusts the DSM API certificate. `pinned` trusts exactly one certificate (by its
 * SHA-256 fingerprint, so a self-signed one works without a CA). `ca` trusts whatever that CA
 * issued, checked against `serverName`.
 */
export type NasTrust =
  | { mode: "pinned"; sha256: string; certPem: string }
  | { mode: "ca"; caPem: string; serverName: string };

/** The https origin an admin enters: scheme, host and optional port, and nothing else. */
export function parseDsmOrigin(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NasError("nas_origin_invalid");
  }
  if (url.protocol !== "https:" || url.origin !== value || url.username || url.password)
    throw new NasError("nas_origin_invalid");
  return url;
}

/** A SHA-256 fingerprint as Node prints it (uppercase, colon-separated), or null if malformed. */
export function normalizeFingerprint(value: string): string | null {
  const hex = value.replace(/[:\s]/g, "").toUpperCase();
  return /^[0-9A-F]{64}$/.test(hex) ? (hex.match(/../g) ?? []).join(":") : null;
}

export function isDsmOrigin(value: string): boolean {
  try {
    parseDsmOrigin(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Addresses Keyway never connects to: "this network", link-local (cloud metadata services),
 * multicast, reserved and unspecified addresses. Loopback and private addresses stay allowed,
 * since a DSM on the LAN is the normal case.
 */
const refused = new BlockList();
refused.addSubnet("0.0.0.0", 8, "ipv4");
refused.addSubnet("169.254.0.0", 16, "ipv4");
refused.addSubnet("224.0.0.0", 4, "ipv4");
refused.addSubnet("240.0.0.0", 4, "ipv4");
refused.addAddress("::", "ipv6");
refused.addSubnet("fe80::", 10, "ipv6");
refused.addSubnet("ff00::", 8, "ipv6");

export function refusedAddress(address: string): boolean {
  const lower = address.toLowerCase();
  const bare = lower.startsWith("::ffff:") && isIPv4(lower.slice(7)) ? lower.slice(7) : lower;
  return refused.check(bare, isIPv4(bare) ? "ipv4" : "ipv6");
}

export type DsmTarget = {
  /** The one address Keyway connects to: resolved and checked here, never resolved again. */
  address: string;
  port: number;
  /** The certificate name to check, when the host is a name rather than an address. */
  servername: string | undefined;
  /** The HTTP Host header, as the origin spells it. */
  host: string;
};

/** Resolves the origin's host once, refuses unsafe addresses, and picks the connection target. */
export async function dsmTarget(origin: URL): Promise<DsmTarget> {
  const hostname = origin.hostname.replace(/^\[(.*)\]$/, "$1");
  let address = hostname;
  if (!isIP(hostname)) {
    let found: { address: string }[];
    try {
      found = await lookup(hostname, { all: true });
    } catch {
      throw new NasError("nas_unavailable");
    }
    if (found.length === 0 || found.some((entry) => refusedAddress(entry.address)))
      throw new NasError("nas_address_refused");
    address = found[0]!.address;
  } else if (refusedAddress(hostname)) {
    throw new NasError("nas_address_refused");
  }
  return {
    address,
    port: Number(origin.port || 443),
    servername: isIP(hostname) ? undefined : hostname,
    host: origin.host,
  };
}

/** Node's certificate verification failures, as opposed to network errors. */
export function isTlsVerifyError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ALTNAME/.test(code);
}

/** The trust in CA form: the chain must validate under the CA and the name must match. */
export type CaTrust = Extract<NasTrust, { mode: "ca" }>;
export type PinnedTrust = Extract<NasTrust, { mode: "pinned" }>;

export function caTrustOptions(
  trust: CaTrust,
  target: Pick<DsmTarget, "servername">,
): Pick<ConnectionOptions, "ca" | "servername"> {
  return { ca: trust.caPem, servername: trust.serverName || target.servername };
}

export type DsmCertificate = {
  sha256: string;
  subject: string;
  issuer: string;
  validFrom: string | null;
  validTo: string | null;
  selfSigned: boolean;
  /** PEM of the certificate, for pinning. */
  pem: string;
};

function isoOrNull(value: string): string | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function describeCertificate(certificate: X509Certificate): DsmCertificate {
  return {
    sha256: certificate.fingerprint256,
    subject: certificate.subject.replaceAll("\n", ", "),
    issuer: certificate.issuer.replaceAll("\n", ", "),
    validFrom: isoOrNull(certificate.validFrom),
    validTo: isoOrNull(certificate.validTo),
    selfSigned:
      certificate.subject === certificate.issuer && certificate.verify(certificate.publicKey),
    pem: certificate.toString(),
  };
}

/** A TLS connection to the target, failing with a NAS code after the timeout. */
function connectTls(options: ConnectionOptions & { host: string; port: number }) {
  return new Promise<TLSSocket>((resolve, reject) => {
    const socket = tlsConnect({ ...options, timeout: DSM_TIMEOUT_MS }, () => {
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.on("error", (error: Error) => {
      socket.destroy();
      reject(
        error instanceof NasError
          ? error
          : new NasError(isTlsVerifyError(error) ? "nas_certificate_untrusted" : "nas_unavailable"),
      );
    });
    socket.on("timeout", () => socket.destroy(new NasError("nas_timeout")));
  });
}

/**
 * A connection to a pinned certificate. A pinned certificate is trusted by its fingerprint alone,
 * so the chain is not validated (it may be signed by a CA the NAS generated); the fingerprint is
 * checked as soon as the handshake completes, before this returns and before any HTTP byte is
 * written. A different certificate is destroyed and reported as `nas_certificate_changed`.
 */
export async function connectPinned(target: DsmTarget, sha256: string): Promise<TLSSocket> {
  const socket = await connectTls({
    host: target.address,
    port: target.port,
    servername: target.servername,
    rejectUnauthorized: false,
  });
  if (socket.getPeerCertificate().fingerprint256 !== sha256) {
    socket.destroy();
    throw new NasError("nas_certificate_changed");
  }
  return socket;
}

/** An HTTPS agent whose single connection is the already verified socket. */
export function verifiedAgent(socket: TLSSocket): Agent {
  const agent = new Agent({ keepAlive: false, maxSockets: 1 });
  agent.createConnection = () => socket;
  return agent;
}

/** The certificate the DSM presents now, without trusting it: the admin confirms it first. */
export async function probeDsmCertificate(origin: URL): Promise<DsmCertificate> {
  const target = await dsmTarget(origin);
  const socket = await connectTls({
    host: target.address,
    port: target.port,
    servername: target.servername,
    rejectUnauthorized: false,
  });
  try {
    const raw = socket.getPeerCertificate().raw;
    if (!raw) throw new NasError("nas_unavailable");
    return describeCertificate(new X509Certificate(raw));
  } finally {
    socket.destroy();
  }
}

/**
 * Proves `trust` before anything is saved: the DSM must answer a handshake under exactly that
 * trust (a pinned certificate must be the one pinned).
 */
export async function verifyDsmTrust(origin: URL, trust: NasTrust): Promise<void> {
  const target = await dsmTarget(origin);
  if (trust.mode === "pinned") {
    (await connectPinned(target, trust.sha256)).destroy();
    return;
  }
  const socket = await connectTls({
    host: target.address,
    port: target.port,
    rejectUnauthorized: true,
    ...caTrustOptions(trust, target),
  });
  socket.destroy();
}
