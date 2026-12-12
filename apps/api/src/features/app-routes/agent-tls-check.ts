import { connect } from "node:tls";

/**
 * Expiry of the certificate Traefik serves for the suffix, read over a local TLS handshake
 * (Traefik keeps acme.json private to itself). Null until a real wildcard certificate is served.
 */
export function certificateExpiry(probe: string, suffix: string | null): Promise<string | null> {
  if (!suffix) return Promise.resolve(null);
  const [host = "127.0.0.1", port = "8443"] = probe.split(":");
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port: Number(port),
      servername: `gateway-probe.${suffix}`,
      rejectUnauthorized: false,
      timeout: 5000,
    });
    const done = (value: string | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerCertificate();
      const names = certificate.subjectaltname ?? "";
      done(
        names.split(", ").includes(`DNS:*.${suffix}`) && certificate.valid_to
          ? new Date(certificate.valid_to).toISOString()
          : null,
      );
    });
    socket.once("timeout", () => done(null));
    socket.once("error", () => done(null));
  });
}
