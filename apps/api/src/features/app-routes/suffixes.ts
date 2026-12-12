import type { Config } from "../../lib/config.ts";
import { CUSTOM_HOST, underSuffix } from "./gateway-config.ts";

export type Zone = "LAB" | "INFRA" | "MEMBER";
export type Ingress = "INTERNAL" | "WAN";

/**
 * Public (WAN) and internal routes live under different wildcard names, so one DNS wildcard
 * each can point at the right entrance: `*.apps.example.com` at the public address and
 * `*.int.example.com` at the LAN/VPN ingress. Without an internal suffix both share one.
 *
 * `custom`: exact host names the operator allows instead of `<label>.<suffix>`
 * (`APP_ROUTE_CUSTOM_HOSTS`, e.g. `docs.example.com`). Only administrators may give a route one,
 * and each serves one route at most.
 */
export type RouteSuffixes = {
  zones?: boolean;
  infra?: string;
  wan: string;
  internal: string;
  custom: readonly string[];
};

export function routeSuffixes(
  config: Pick<
    Config,
    "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX" | "APP_ROUTE_CUSTOM_HOSTS"
  > &
    Partial<Pick<Config, "APP_ROUTE_ZONES_ENABLED" | "APP_ROUTE_INFRA_SUFFIX">>,
): RouteSuffixes | null {
  const wan = config.APP_ROUTE_SUFFIX;
  if (!wan) return null;
  return {
    wan,
    ...(config.APP_ROUTE_ZONES_ENABLED && {
      zones: true,
      ...(config.APP_ROUTE_INFRA_SUFFIX && { infra: config.APP_ROUTE_INFRA_SUFFIX }),
    }),
    internal: config.APP_ROUTE_INTERNAL_SUFFIX ?? wan,
    custom: config.APP_ROUTE_CUSTOM_HOSTS,
  };
}

export const suffixFor = (suffixes: RouteSuffixes, ingress: Ingress) =>
  ingress === "WAN" ? suffixes.wan : suffixes.internal;

/** The columns that decide where a route is served. */
export type RouteAddress = {
  zone?: Zone | undefined;
  namespace?: string | undefined;
  hostnameLabel: string;
  ingress: Ingress;
  customHost: string | null;
};

/** A route input's address: an input without `customHost` has none. */
export const inputAddress = (input: {
  zone?: Zone | undefined;
  namespace?: string | undefined;
  hostnameLabel: string;
  ingress: Ingress;
  customHost?: string | null | undefined;
}): RouteAddress => ({
  hostnameLabel: input.hostnameLabel,
  zone: input.zone,
  namespace: input.namespace,
  ingress: input.ingress,
  customHost: input.customHost ?? null,
});

/** Empty when the operator has disabled this zone. Never remap to the shared suffix. */
export function routeHost(suffixes: RouteSuffixes, route: RouteAddress): string {
  const base = suffixFor(suffixes, route.ingress);
  if (route.zone === "INFRA")
    return suffixes.zones && suffixes.infra && route.ingress === "WAN" && !route.customHost
      ? `${route.hostnameLabel}.${suffixes.infra}`
      : "";
  if (route.zone === "MEMBER")
    return suffixes.zones && route.namespace && !route.customHost
      ? `${route.hostnameLabel}.${route.namespace}.${base}`
      : "";
  return route.customHost ?? `${route.hostnameLabel}.${base}`;
}

/**
 * Why a host cannot be on the custom-host list, or null. A custom host never falls under a
 * route suffix (that name belongs to `<label>.<suffix>` routes and their wildcard certificate)
 * and is never Keyway's own host.
 */
export function customHostProblem(
  host: string,
  context: { suffixes: readonly string[]; reserved: readonly string[] },
): "invalid" | "under_suffix" | "reserved" | null {
  if (!CUSTOM_HOST.test(host)) return "invalid";
  if (context.suffixes.some((suffix) => underSuffix(host, suffix))) return "under_suffix";
  if (context.reserved.includes(host)) return "reserved";
  return null;
}
