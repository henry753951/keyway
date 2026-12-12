import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";

/**
 * The apps-gateway configuration: what Keyway signs and the gateway agent verifies and checks
 * again (Traefik rendering is in gateway-routing.ts). Pure functions only, shared by both
 * sides, so a route the API would refuse is also refused at the gateway.
 */

// ── Networks ────────────────────────────────────────────────────────────────

export type Cidr = { family: 4 | 6; base: bigint; prefix: number; text: string };

function ipBits(address: string): { family: 4 | 6; value: bigint } | null {
  const family = isIP(address);
  if (family === 4) {
    const parts = address.split(".").map(Number);
    return {
      family: 4,
      value: parts.reduce((total, part) => (total << 8n) | BigInt(part), 0n),
    };
  }
  if (family === 6) {
    if (address.includes(".") || address.includes("%")) return null; // no embedded IPv4 / zones
    const [head = "", tail = ""] = address.split("::");
    const left = head ? head.split(":") : [];
    const right = address.includes("::") ? (tail ? tail.split(":") : []) : [];
    const groups = address.includes("::")
      ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
      : left;
    if (groups.length !== 8) return null;
    return {
      family: 6,
      value: groups.reduce((total, group) => (total << 16n) | BigInt(`0x${group || "0"}`), 0n),
    };
  }
  return null;
}

function formatBits(family: 4 | 6, value: bigint): string {
  if (family === 4)
    return [24n, 16n, 8n, 0n].map((shift) => Number((value >> shift) & 255n)).join(".");
  const groups = Array.from({ length: 8 }, (_, index) =>
    Number((value >> BigInt((7 - index) * 16)) & 0xffffn).toString(16),
  );
  return groups.join(":");
}

/** A network in CIDR form whose address is the network address (no host bits set). */
export function parseCidr(text: string): Cidr | null {
  const match = /^([^/]+)\/(\d{1,3})$/.exec(text.trim());
  if (!match) return null;
  const ip = ipBits(match[1]!);
  const prefix = Number(match[2]);
  if (!ip || prefix > (ip.family === 4 ? 32 : 128)) return null;
  const width = ip.family === 4 ? 32 : 128;
  const hostMask = (1n << BigInt(width - prefix)) - 1n;
  if (ip.value & hostMask) return null;
  return {
    family: ip.family,
    base: ip.value,
    prefix,
    text: `${formatBits(ip.family, ip.value)}/${prefix}`,
  };
}

export function cidrContains(network: Cidr, address: string): boolean {
  const ip = ipBits(address);
  if (!ip || ip.family !== network.family) return false;
  const width = ip.family === 4 ? 32 : 128;
  const shift = BigInt(width - network.prefix);
  return ip.value >> shift === network.base >> shift;
}

export function cidrOverlaps(a: Cidr, b: Cidr): boolean {
  if (a.family !== b.family) return false;
  const width = a.family === 4 ? 32 : 128;
  const shift = BigInt(width - Math.min(a.prefix, b.prefix));
  return a.base >> shift === b.base >> shift;
}

const cidrs = (values: readonly string[]) =>
  values.map((value) => {
    const parsed = parseCidr(value);
    if (!parsed) throw new Error(`Invalid built-in CIDR ${value}`);
    return parsed;
  });

/**
 * Never a route target, whatever is approved: loopback, link-local and cloud metadata,
 * unspecified and multicast. Operators add their own ingress and control addresses with
 * GATEWAY_BLOCKED_CIDRS; those always apply too.
 */
export const ALWAYS_BLOCKED = cidrs([
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "100.100.100.200/32",
  "::/128",
  "::1/128",
  "fe80::/10",
  "ff00::/8",
  "::/96",
  "::ffff:0:0/96",
  "64:ff9b::/96",
  "64:ff9b:1::/48",
  "fd00:ec2::254/128",
  "fd20:ce::254/128",
]);

export function parseCidrList(value: string | undefined): Cidr[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const parsed = parseCidr(item);
      if (!parsed) throw new Error(`Invalid CIDR in list: ${item}`);
      return parsed;
    });
}

export type TargetProblem = "not_ip" | "blocked_target" | "network_not_approved";

/** Why an upstream IP may not be used, or null when it may. */
export function targetProblem(
  address: string,
  approved: readonly Cidr[],
  blocked: readonly Cidr[] = [],
  allowAnyUpstream = false,
): TargetProblem | null {
  if (!ipBits(address)) return "not_ip";
  if ([...ALWAYS_BLOCKED, ...blocked].some((network) => cidrContains(network, address)))
    return "blocked_target";
  if (!allowAnyUpstream && !approved.some((network) => cidrContains(network, address)))
    return "network_not_approved";
  return null;
}

/**
 * Public/private networks are allowed; ranges wholly inside a forbidden one (always, or this
 * deployment's GATEWAY_BLOCKED_CIDRS) are never useful approvals.
 */
export function networkProblem(network: Cidr, blocked: readonly Cidr[] = []): "blocked" | null {
  return [...ALWAYS_BLOCKED, ...blocked].some(
    (space) =>
      space.family === network.family &&
      space.prefix <= network.prefix &&
      cidrOverlaps(space, network),
  )
    ? "blocked"
    : null;
}

// ── Configuration ───────────────────────────────────────────────────────────

export const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A custom route host: a full lowercase DNS name (`docs.example.com`), TLD letters only. */
export const CUSTOM_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const RESERVED_LABELS = new Set([
  "admin",
  "api",
  "auth",
  "id",
  "identity",
  "login",
  "keyway",
  "sso",
  "www",
  "_keyway",
]);

/** Path prefixes: start with "/", no trailing "/", plain URL path characters only. */
export const RULE_PREFIX = /^(?:\/[A-Za-z0-9._~@:+-]+)+$/;
export const RULE_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
/** A custom header for access tokens; never one Traefik or the gateway itself relies on. */
export const TOKEN_HEADER = /^X-(?!Forwarded-|Auth-Request-|Keyway-)[A-Za-z0-9-]{1,48}$/i;

/** What a request on a path needs before it reaches the app. */
export const REQUIREMENTS = ["PUBLIC", "SIGN_IN", "SIGN_IN_OR_TOKEN", "TOKEN"] as const;
export type Requirement = (typeof REQUIREMENTS)[number];

const ruleMethods = z.array(z.enum(RULE_METHODS)).max(RULE_METHODS.length);
const ingressSchema = z.enum(["INTERNAL", "WAN"]);
const sourceAllowlist = z.array(z.string().max(49)).max(64);
const addressFields = {
  scheme: z.enum(["http", "https"]),
  host: z.string().max(45),
  port: z.number().int().min(1).max(65535),
  insecure: z.boolean(),
};

export const AUDIENCES = ["ANY", "MEMBERS", "EXTERNALS"] as const;
export type Audience = (typeof AUDIENCES)[number];
const ruleSchema = z
  .object({
    id: z.uuid(),
    prefix: z.string().max(200).regex(RULE_PREFIX),
    methods: ruleMethods,
    requirement: z.enum(REQUIREMENTS),
    audience: z.enum(AUDIENCES).optional(),
  })
  .strict();
export type GatewayRule = z.infer<typeof ruleSchema>;

const routeSchema = z
  .object({
    id: z.uuid(),
    host: z.string().max(253),
    ingress: ingressSchema,
    /** Off: the route stays routed and the access check answers with the maintenance page. */
    enabled: z.boolean(),
    upstream: z.object(addressFields).strict(),
    sourceAllowlist,
    tokenHeader: z.string().regex(TOKEN_HEADER).nullable(),
    /** The route's own requirement (paths without a rule) and whether members may sign in. */
    access: z
      .object({
        mode: z.enum(["PUBLIC", "SIGN_IN"]),
        members: z.boolean(),
        externals: z.boolean().optional(),
      })
      .strict(),
    rules: z.array(ruleSchema).max(50),
  })
  .strict();
export type GatewayRoute = z.infer<typeof routeSchema>;
export type GatewayUpstream = GatewayRoute["upstream"];

/**
 * One Traefik router per route, and the path rules are matched by the agent. Every
 * field a route needs is explicit (no defaults), so the signed bytes say exactly what is served.
 */
export const gatewayConfigSchema = z
  .object({
    format: z.literal(2),
    version: z.number().int().positive(),
    issuedAt: z.iso.datetime(),
    suffix: z.string().max(200),
    internalSuffix: z.string().max(200).optional(),
    zones: z.literal(true).optional(),
    infraSuffix: z.string().max(200).optional(),
    /**
     * The exact hosts routes use instead of `<label>.<suffix>` (the operator's allow-list, only the
     * ones routes use). Sent only when there are any, so agents without the field keep accepting
     * the configuration.
     */
    customHosts: z.array(z.string().max(253)).max(50).optional(),
    networks: z.array(z.string().max(49)).max(256),
    allowAnyUpstream: z.boolean(),
    routes: z.array(routeSchema).max(500),
  })
  .strict();
export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;

/** A signed body as a configuration. Throws when it does not match. */
export function parseGatewayConfig(raw: unknown): GatewayConfig {
  return gatewayConfigSchema.parse(raw);
}

/** The suffix a route of this ingress lives under in a signed configuration. */
export const configSuffix = (
  config: Pick<GatewayConfig, "suffix" | "internalSuffix">,
  ingress: "INTERNAL" | "WAN",
) => (ingress === "WAN" ? config.suffix : (config.internalSuffix ?? config.suffix));

export type RouteIssueCode =
  | "host_invalid"
  | "duplicate_host"
  | TargetProblem
  | "source_allowlist_invalid"
  | "duplicate_rule"
  | "rule_dot_segment";
export type RouteIssue = { routeId: string; code: RouteIssueCode; message: string };

/**
 * The invariants, split by what they spoil: `global` problems make the whole configuration
 * unusable, a route issue only that route. Keyway refuses to sign either; the agent refuses a
 * configuration with global problems and quarantines routes with issues.
 */
export function configIssues(
  config: Pick<
    GatewayConfig,
    | "suffix"
    | "internalSuffix"
    | "zones"
    | "infraSuffix"
    | "customHosts"
    | "networks"
    | "allowAnyUpstream"
  > & {
    routes: (Pick<
      GatewayRoute,
      "id" | "host" | "ingress" | "upstream" | "sourceAllowlist" | "rules"
    > &
      Partial<Pick<GatewayRoute, "access">>)[];
  },
  blocked: readonly Cidr[] = [],
): { global: string[]; routes: RouteIssue[] } {
  const global: string[] = [];
  const routes: RouteIssue[] = [];
  const networks = config.networks.map(parseCidr);
  if (networks.some((network) => !network || networkProblem(network)))
    global.push("networks: invalid or blocked");
  const approved = networks.filter((network): network is Cidr => Boolean(network));
  const suffixes = [config.suffix, ...(config.internalSuffix ? [config.internalSuffix] : [])];
  const infra = config.infraSuffix;
  if (infra) {
    if (
      !config.zones ||
      !CUSTOM_HOST.test(infra) ||
      suffixes.some((name) => underSuffix(name, infra) || underSuffix(infra, name))
    )
      global.push("infraSuffix: invalid or overlapping");
    suffixes.push(infra);
  }
  const customHosts = new Set(config.customHosts ?? []);
  for (const host of customHosts)
    if (!CUSTOM_HOST.test(host) || suffixes.some((suffix) => underSuffix(host, suffix)))
      global.push("customHosts: invalid or under a route suffix");
  const hosts = new Set<string>();
  for (const route of config.routes) {
    const issue = (code: RouteIssueCode, message: string = code) =>
      routes.push({ routeId: route.id, code, message });
    const suffix = configSuffix(config, route.ingress);
    if (customHosts.has(route.host)) {
      // A custom host is served as written: valid, and never under a suffix.
      if (!CUSTOM_HOST.test(route.host) || suffixes.some((item) => underSuffix(route.host, item)))
        issue("host_invalid", "custom host must be a valid name outside the route suffixes");
    } else {
      const administrative = !!infra && underSuffix(route.host, infra);
      if (
        administrative &&
        (route.access?.mode !== "SIGN_IN" ||
          !route.access.members ||
          route.access.externals ||
          route.rules.some((rule) => rule.requirement !== "SIGN_IN"))
      )
        issue("host_invalid", "infrastructure routes require member sign-in");
      const parent = administrative ? infra : suffix;
      const labels = route.host.endsWith(`.${parent}`)
        ? route.host.slice(0, -parent.length - 1).split(".")
        : [];
      const member = config.zones && !administrative && labels.length === 2;
      if (
        (administrative && route.ingress !== "WAN") ||
        (!member && labels.length !== 1) ||
        labels.some((label) => !HOSTNAME_LABEL.test(label) || RESERVED_LABELS.has(label))
      )
        issue(
          "host_invalid",
          config.zones
            ? "host does not belong to a configured route zone"
            : `host must be one label under ${suffix} or a custom host`,
        );
    }
    if (hosts.has(route.host)) issue("duplicate_host", "duplicate host");
    hosts.add(route.host);
    const target = targetProblem(route.upstream.host, approved, blocked, config.allowAnyUpstream);
    if (target) issue(target);
    if (route.sourceAllowlist.some((value) => !parseCidr(value)))
      issue("source_allowlist_invalid", "invalid source allowlist");
    const keys = route.rules.map((rule) => `${rule.prefix} ${[...rule.methods].sort().join(",")}`);
    if (new Set(keys).size !== keys.length) issue("duplicate_rule", "duplicate rule");
    if (
      route.rules.some((rule) =>
        rule.prefix.split("/").some((part) => part === "." || part === ".."),
      )
    )
      issue("rule_dot_segment", "rule prefix with dot segments");
  }
  return { global, routes };
}

/** Whether `host` is `suffix` or a name below it. */
export const underSuffix = (host: string, suffix: string) =>
  host === suffix || host.endsWith(`.${suffix}`);

/**
 * Checked on both sides: unique hosts under the suffix, strict IP targets obeying the signed
 * network policy and all hard blocks, plus valid client CIDRs.
 */
export function configProblems(
  config: Parameters<typeof configIssues>[0],
  blocked: readonly Cidr[] = [],
): string[] {
  const { global, routes } = configIssues(config, blocked);
  return [...global, ...routes.map((issue) => `${issue.routeId}: ${issue.message}`)];
}

/** Identity headers only the gateway sets; a visitor's copies are always removed. */
export const IDENTITY_HEADERS = [
  "X-Auth-Request-Kind",
  "X-Auth-Request-User",
  "X-Auth-Request-Email",
  "X-Auth-Request-Preferred-Username",
  "X-Auth-Request-Name",
  "X-Auth-Request-Groups",
  "X-Auth-Request-Picture",
  "X-Keyway-Token-Id",
  "X-Keyway-Identity",
] as const;

/** JSON with object keys sorted at every level: the exact bytes that are signed. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** Ed25519 over the canonical body. Keys are base64 DER (PKCS#8 private, SPKI public). */
export function signConfig(body: string, privateKeyBase64: string): string {
  const key = createPrivateKey({
    key: Buffer.from(privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return sign(null, Buffer.from(body), key).toString("base64");
}

export function verifyConfig(body: string, signature: string, publicKeyBase64: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKeyBase64, "base64"),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(body), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}
