import {
  configIssues,
  parseCidrList,
  parseGatewayConfig,
  verifyConfig,
  type GatewayConfig,
} from "./gateway-config.ts";

export type Signed = { version: number; body: string; signature: string };

export type RouteError = { routeId: string; code: string };

/**
 * Decides whether a signed configuration may replace what is applied. Returns the configuration
 * with the routes this agent cannot serve, or why it was refused as a whole (the applied one
 * then stays in place). A route-level problem, local or not, only quarantines that route: one
 * bad route never freezes every other change.
 */
export function acceptConfig(
  signed: Signed,
  appliedVersion: number | null,
  publicKey: string,
  blocked: string | undefined,
  wanEnabled = false,
  adminSuffix?: string,
): { config: GatewayConfig; quarantined: RouteError[] } | { refused: string } {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return { refused: "bad_signature" };
  let parsed: GatewayConfig;
  try {
    parsed = parseGatewayConfig(JSON.parse(signed.body));
  } catch {
    return { refused: "bad_schema" };
  }
  if (parsed.version !== signed.version) return { refused: "version_mismatch" };
  // A replayed or restored older version never replaces a newer one.
  if (appliedVersion !== null && parsed.version < appliedVersion)
    return { refused: "older_version" };
  if (adminSuffix && parsed.infraSuffix !== adminSuffix)
    return { refused: "admin_suffix_mismatch" };
  const blocks = parseCidrList(blocked);
  const issues = configIssues(parsed, blocks);
  if (issues.global.length) return { refused: `invalid: ${issues.global[0]}` };
  const quarantined = new Map<string, string>();
  for (const issue of issues.routes)
    if (!quarantined.has(issue.routeId)) quarantined.set(issue.routeId, issue.code);
  if (!wanEnabled)
    for (const route of parsed.routes)
      if (route.ingress === "WAN" && !quarantined.has(route.id))
        quarantined.set(route.id, "wan_disabled");
  const byRoute = (a: RouteError, b: RouteError) => (a.routeId < b.routeId ? -1 : 1);
  return {
    config: parsed,
    quarantined: [...quarantined].map(([routeId, code]) => ({ routeId, code })).sort(byRoute),
  };
}
