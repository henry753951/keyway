import { connect } from "node:tls";

/** Inspect the local entrypoint without sharing Traefik's private ACME state. */
function probeExpiry(
  probe: string,
  servername: string,
  expectedName: string,
): Promise<string | null> {
  const [host = "127.0.0.1", port = "8443"] = probe.split(":");
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port: Number(port),
      servername,
      // Preserve the legacy wildcard expiry probe. Exact host probes also verify trust.
      rejectUnauthorized: servername === expectedName,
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
        names.split(", ").includes(`DNS:${expectedName}`) && certificate.valid_to
          ? new Date(certificate.valid_to).toISOString()
          : null,
      );
    });
    socket.once("timeout", () => done(null));
    socket.once("error", () => done(null));
  });
}

export function certificateExpiry(probe: string, suffix: string | null): Promise<string | null> {
  return suffix
    ? probeExpiry(probe, `gateway-probe.${suffix}`, `*.${suffix}`)
    : Promise.resolve(null);
}

/**
 * Rotate through WAN names in bounded batches. Keep the existing agent report contract:
 * earliest expiry across all served WAN names, unknown until every certificate is trusted.
 */
export function hostCertificateMonitor(probe: string, inspect = probeExpiry) {
  const results = new Map<string, string | null>();
  const pending = new Set<string>();
  return async (names: readonly string[]): Promise<string | null> => {
    const served = new Set(names);
    for (const name of results.keys()) if (!served.has(name)) results.delete(name);
    for (const name of served) if (!results.has(name)) results.set(name, null);
    const batch = [...results.keys()].filter((name) => !pending.has(name)).slice(0, 8);
    await Promise.all(
      batch.map(async (name) => {
        pending.add(name);
        try {
          const expiry = await inspect(probe, name, name).catch(() => null);
          if (results.delete(name)) results.set(name, expiry);
        } finally {
          pending.delete(name);
        }
      }),
    );
    let earliest: string | null = null;
    for (const name of served) {
      const value = results.get(name);
      if (!value) return null;
      if (!earliest || value < earliest) earliest = value;
    }
    return earliest;
  };
}
