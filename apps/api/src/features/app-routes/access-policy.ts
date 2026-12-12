import type { Audience, GatewayConfig, GatewayRoute, Requirement } from "./gateway-config.ts";
import { routeRoutingHash } from "./gateway-routing.ts";

/**
 * The policy plane of a signed configuration, compiled once per accepted version: which
 * requirement applies to a path and method of a route. Shared by Keyway and the agent; the
 * agent's access check is the only place a path rule is matched, so Traefik and the agent can
 * never disagree about which rule applied.
 */

/**
 * What a path needs. Besides the configured values, `DENY` (no credential is enough) and `NONE`
 * (no audience may sign in) arise when several rules must all hold at once.
 */
export type PathRequirement = {
  requirement: Requirement | "DENY";
  audience: Audience | "NONE";
  /** The matching rule, or null for the route's own requirement or a combination. */
  ruleId: string | null;
};

// Requirements and audiences as sets, so "both must hold" is an intersection and never widens:
// anonymous 1, member or guest session 2, access token 4; members 1, external people 2.
const CREDENTIALS = { PUBLIC: 7, SIGN_IN_OR_TOKEN: 6, SIGN_IN: 2, TOKEN: 4, DENY: 0 } as const;
const AUDIENCE_SETS = { ANY: 3, MEMBERS: 1, EXTERNALS: 2, NONE: 0 } as const;
const fromMask = <T extends string>(table: Record<T, number>, mask: number): T =>
  (Object.keys(table) as T[]).find((key) => table[key] === mask)!;

type Entry = { credentials: number; audiences: number; ruleId: string | null };
const entry = (
  requirement: PathRequirement["requirement"],
  audience: PathRequirement["audience"],
  ruleId: string | null,
): Entry => ({
  credentials: CREDENTIALS[requirement],
  audiences: AUDIENCE_SETS[audience],
  ruleId,
});
const both = (a: Entry, b: Entry): Entry => {
  const credentials = a.credentials & b.credentials;
  const audiences = a.audiences & b.audiences;
  const same = (x: Entry) => x.credentials === credentials && x.audiences === audiences;
  return { credentials, audiences, ruleId: same(a) ? a.ruleId : same(b) ? b.ruleId : null };
};
const toRequirement = (value: Entry): PathRequirement => ({
  requirement: fromMask(CREDENTIALS, value.credentials),
  audience: fromMask(AUDIENCE_SETS, value.audiences),
  ruleId: value.ruleId,
});

/** HEAD is answered like GET by apps, so it is decided like GET. */
const methodKey = (method: string) => (method === "HEAD" ? "GET" : method);

/** Every rule for one prefix (spelled one way). */
type PrefixGroup = {
  prefix: string;
  below: string;
  /** The first rule for every method (configured order). */
  generic: Entry | null;
  /** The first rule listing each method. */
  methods: Map<string, Entry>;
  /** For a method no rule lists, when there is no rule for every method: all of them at once. */
  unlisted: Entry;
};
export type RuleMatcher = {
  /** Longest prefix first; `exact` as configured, `folded` in lower case. */
  readonly exact: readonly PrefixGroup[];
  readonly folded: readonly PrefixGroup[];
  readonly fallback: Entry;
};

function groups(
  route: Pick<GatewayRoute, "rules">,
  spell: (prefix: string) => string,
  fallback: Entry,
): PrefixGroup[] {
  const byPrefix = new Map<string, PrefixGroup>();
  // The configured spelling behind each held entry: within one spelling the first rule wins
  // (configured order); spellings that fold together must all hold.
  const origin = new Map<Entry, string>();
  const merge = (held: Entry | null | undefined, value: Entry, prefix: string) => {
    if (!held) return value;
    if (origin.get(held)?.split("|").includes(prefix)) return held;
    const merged = both(held, value);
    origin.set(merged, `${origin.get(held)}|${prefix}`);
    return merged;
  };
  for (const rule of route.rules) {
    const prefix = spell(rule.prefix);
    const group = byPrefix.get(prefix) ?? {
      prefix,
      below: `${prefix}/`,
      generic: null,
      methods: new Map<string, Entry>(),
      unlisted: fallback,
    };
    byPrefix.set(prefix, group);
    const value = entry(rule.requirement, rule.audience ?? "ANY", rule.id);
    origin.set(value, rule.prefix);
    group.unlisted = both(group.unlisted, value);
    if (!rule.methods.length) group.generic = merge(group.generic, value, rule.prefix);
    for (const method of new Set(rule.methods.map(methodKey)))
      group.methods.set(method, merge(group.methods.get(method), value, rule.prefix));
  }
  return [...byPrefix.values()].sort((a, b) => b.prefix.length - a.prefix.length);
}

/**
 * Compiled once per configuration. For each path the longest matching prefix decides (a prefix
 * matches itself and every path below it: `/api` matches `/api` and `/api/x`, not `/apix`). At
 * that prefix, a rule listing the method wins over a rule for every method. A method that no
 * rule there lists, where every rule there lists methods, needs all of that prefix's rules and
 * the route's own requirement at once: listing methods never opens the others.
 */
export function compileRules(route: Pick<GatewayRoute, "access" | "rules">): RuleMatcher {
  const fallback = entry(route.access.mode, "ANY", null);
  return {
    exact: groups(route, (prefix) => prefix, fallback),
    folded: groups(route, (prefix) => prefix.toLowerCase(), fallback),
    fallback,
  };
}

function lookup(list: readonly PrefixGroup[], fallback: Entry, path: string, method: string) {
  for (const group of list)
    if (path === group.prefix || path.startsWith(group.below))
      return group.methods.get(method) ?? group.generic ?? group.unlisted;
  return fallback;
}

/**
 * What a request needs; `path` is decoded (see `matchPath`), `method` upper case. The path is
 * matched as spelled and case-insensitively (apps differ in how they treat case); when the two
 * disagree, both must hold.
 */
export function requirementFor(
  matcher: RuleMatcher,
  path: string,
  method: string,
): PathRequirement {
  const key = methodKey(method);
  return toRequirement(
    both(
      lookup(matcher.exact, matcher.fallback, path, key),
      lookup(matcher.folded, matcher.fallback, path.toLowerCase(), key),
    ),
  );
}

/**
 * Encoded separators, dots, percent signs, semicolons or NUL; backslashes; path parameters
 * (`;`); empty or dot segments.
 */
const AMBIGUOUS = /%2f|%5c|%2e|%25|%3b|%00|;|\\|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/i;

/**
 * The path of a forwarded request URI as the app will see it, or null when it is ambiguous (the
 * app might read it differently). Other escapes are decoded, so `/%61pi` cannot slip past a rule
 * for `/api`.
 */
export function matchPath(uri: string): string | null {
  const path = uri.split("?")[0] ?? "";
  if (!path.startsWith("/") || AMBIGUOUS.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

export type RoutePolicy = {
  route: GatewayRoute;
  matcher: RuleMatcher;
  /** Of the route's routing fields; Traefik's router for it carries the hash it was made from. */
  routingHash: string;
};

/** A configuration indexed for the access check; quarantined routes are not served here. */
export class PolicyTable {
  readonly version: number;
  readonly routes: ReadonlyMap<string, RoutePolicy>;
  /** Route id → why this agent cannot serve it (see `quarantine` in the agent). */
  readonly quarantined: ReadonlyMap<string, string>;
  private readonly hosts: ReadonlyMap<string, RoutePolicy>;
  constructor(config: GatewayConfig, quarantined: ReadonlyMap<string, string> = new Map()) {
    this.version = config.version;
    this.quarantined = quarantined;
    this.routes = new Map(
      config.routes.map((route) => [
        route.id,
        { route, matcher: compileRules(route), routingHash: routeRoutingHash(route) },
      ]),
    );
    this.hosts = new Map(
      [...this.routes.values()]
        .filter(({ route }) => route.enabled && !quarantined.has(route.id))
        .map((policy) => [policy.route.host, policy]),
    );
  }
  /** An enabled route this agent serves on `host` (the sign-in callback's lookup). */
  servedOn(host: string): RoutePolicy | undefined {
    return this.hosts.get(host);
  }
}
