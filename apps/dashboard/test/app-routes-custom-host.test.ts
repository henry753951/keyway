import { expect, test } from "bun:test";
import { effectiveHost, takenCustomHosts } from "../src/features/app-routes/client";
import type { AppRoute } from "../src/features/app-routes/client";

const suffixes = { wan: "apps.example.com", internal: "int.example.com" };

test("a custom host replaces <label>.<suffix>, as the server serves it", () => {
  expect(effectiveHost({ hostnameLabel: "docs", ingress: "WAN", customHost: null }, suffixes)).toBe(
    "docs.apps.example.com",
  );
  expect(
    effectiveHost({ hostnameLabel: "docs", ingress: "INTERNAL", customHost: null }, suffixes),
  ).toBe("docs.int.example.com");
  expect(
    effectiveHost(
      { hostnameLabel: "docs", ingress: "INTERNAL", customHost: "docs.example.com" },
      suffixes,
    ),
  ).toBe("docs.example.com");
});

test("the custom hosts other routes use are not offered; the route's own is kept", () => {
  const routes = [
    { id: "a", customHost: "docs.example.com" },
    { id: "b", customHost: null },
    { id: "c", customHost: "wiki.example.com" },
  ] as Pick<AppRoute, "id" | "customHost">[] as AppRoute[];
  expect(takenCustomHosts(routes)).toEqual(["docs.example.com", "wiki.example.com"]);
  expect(takenCustomHosts(routes, "a")).toEqual(["wiki.example.com"]);
});

test("zoned previews preserve the original member namespace and never fall back to shared hosts", () => {
  const names = { ...suffixes, zonesEnabled: true, namespace: "other", infra: "ops.example.org" };
  const route = {
    hostnameLabel: "docs",
    ingress: "WAN",
    zone: "MEMBER",
    namespace: "original",
  } as const;
  expect(effectiveHost(route, names)).toBe("docs.original.apps.example.com");
  expect(effectiveHost({ ...route, ingress: "INTERNAL" }, names)).toBe(
    "docs.original.int.example.com",
  );
  expect(effectiveHost({ ...route, zone: "INFRA" }, names)).toBe("docs.ops.example.org");
  expect(effectiveHost(route, suffixes)).toBe("");
  expect(effectiveHost({ ...route, zone: "INFRA" }, suffixes)).toBe("");
  expect(effectiveHost({ ...route, zone: "LAB" }, names)).toBe("docs.apps.example.com");
});
