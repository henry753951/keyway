import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";

/** Exact interface hosts protect this agent independently of the API's signed policy. */
export function runtimeBlockedCidrs(
  blocked: string | undefined,
  interfaces = networkInterfaces(),
): string {
  const hosts = Object.values(interfaces).flatMap((entries) =>
    (entries ?? []).map(
      ({ address, family }) => `${address.split("%")[0]}/${family === "IPv4" ? 32 : 128}`,
    ),
  );
  return [blocked, ...hosts].filter(Boolean).join(",");
}

/** Resolve both address families; partial DNS failures cannot silently omit self targets. */
export async function discoverIngressCidrs(
  hosts: string[],
  query?: (host: string, family: 4 | 6) => Promise<string[]>,
): Promise<string> {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const resolve =
    query ?? ((host, family) => (family === 4 ? resolver.resolve4(host) : resolver.resolve6(host)));
  const addresses = await Promise.all(
    [...new Set(hosts)].map(async (host) => {
      const replies = await Promise.allSettled([resolve(host, 4), resolve(host, 6)]);
      const ips: string[] = [];
      for (const reply of replies) {
        if (reply.status === "fulfilled") ips.push(...reply.value);
        else if (
          !(
            reply.reason &&
            typeof reply.reason === "object" &&
            "code" in reply.reason &&
            reply.reason.code === "ENODATA"
          )
        )
          throw new Error("Ingress DNS unavailable");
      }
      if (!ips.length || ips.some((address) => !isIP(address)))
        throw new Error("Ingress DNS has no valid addresses");
      return ips.map((address) => `${address}/${isIP(address) === 4 ? 32 : 128}`);
    }),
  );
  return addresses.flat().join(",");
}
