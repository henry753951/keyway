import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppRoutes, type AppRoutesOverview } from "../src/features/app-routes/client";
import {
  IngressFields,
  TargetFields,
  type Draft,
} from "../src/features/app-routes/components/route-fields";
import { RoutesList } from "../src/features/catalog/routes-list";

// The list toolbar reads its state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const data: AppRoutesOverview = {
  configured: false,
  wanConfigured: false,
  wanAddress: null,
  allowAnyUpstream: true,
  suffix: "apps.example.test",
  internalSuffix: null,
  zonesEnabled: false,
  zonesAllowed: false,
  namespace: "",
  infraSuffix: null,
  roles: [],
  networks: [],
  customHosts: [],
  routes: [],
  gateways: [],
  sync: {
    cursor: "c",
    configVersion: null,
    configAt: null,
    generation: 0,
    agents: [],
    notServed: [],
  },
};
const draft: Draft = {
  name: "Example",
  hostnameLabel: "example",
  ingress: "INTERNAL",
  upstream: { scheme: "http", host: "8.8.8.8", port: 80, insecure: false },
  enabled: false,
  access: "PUBLIC",
  accessRoles: [],
  directoryRoles: [],
  listed: false,
  allowlistText: "",
};

test("enabled policy removes network-registration errors and creation prerequisite", () => {
  const target = (allowAnyUpstream: boolean) =>
    renderToStaticMarkup(
      <TargetFields
        draft={draft}
        set={() => {}}
        suffix={data.suffix!}
        roles={[]}
        networks={[]}
        allowAnyUpstream={allowAnyUpstream}
      />,
    );
  expect(target(true)).toContain('aria-invalid="false"');
  expect(target(true)).not.toContain("不在可轉送網段");
  expect(target(false)).toContain("不在可轉送網段");
  const overview = (allowAnyUpstream: boolean) =>
    renderToStaticMarkup(
      <RoutesList
        isAdmin
        data={{ ...data, allowAnyUpstream }}
        hrefOf={(id) => `/admin/routes/a/${id}`}
        open={() => {}}
        create={() => {}}
        reload={() => {}}
        openNetworks={() => {}}
      />,
    );
  expect(overview(true)).toContain("新增第一個自架服務");
  expect(overview(true)).not.toContain("先設定可轉送網段");
  expect(overview(false)).toContain("先設定可轉送網段");
  // Nothing waits to be applied any more: the line says where the gateways stand.
  expect(overview(true)).not.toContain("套用");
  expect(overview(true)).toContain("尚未完成設定");
  // Members: no network settings.
  const memberView = renderToStaticMarkup(
    <RoutesList
      isAdmin={false}
      data={{ ...data, allowAnyUpstream: false }}
      hrefOf={(id) => `/admin/routes/a/${id}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
      openNetworks={() => {}}
    />,
  );
  expect(memberView).not.toContain('aria-label="可轉送網段"');
  expect(memberView).not.toContain("設定網段");
  expect(memberView).toContain("管理員設定可轉送網段後即可新增");
});

test("overview response exposes policy state but remains unconfigured without activation keys", async () => {
  globalThis.fetch = async () => Response.json(data);
  const result = await loadAppRoutes(new AbortController().signal);
  expect(result.allowAnyUpstream).toBe(true);
  expect(result.sync.generation).toBe(0);
  expect(result.configured).toBe(false);
});

test("restricted-mode UI accepts registered public IPv4/IPv6 and labels the network list without an internal-only claim", () => {
  for (const [cidr, host] of [
    ["198.51.100.0/24", "198.51.100.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ]) {
    const networks = [{ id: "test-network", cidr: cidr!, label: "Public network", routes: 0 }];
    const target = renderToStaticMarkup(
      <TargetFields
        draft={{ ...draft, upstream: { ...draft.upstream, host: host! } }}
        set={() => {}}
        suffix={data.suffix!}
        roles={[]}
        networks={networks}
        allowAnyUpstream={false}
      />,
    );
    expect(target).toContain('aria-invalid="false"');
    expect(target).not.toContain("不在可轉送網段");
    const overview = renderToStaticMarkup(
      <RoutesList
        isAdmin
        data={{ ...data, allowAnyUpstream: false, networks }}
        hrefOf={(id) => `/admin/routes/a/${id}`}
        open={() => {}}
        create={() => {}}
        reload={() => {}}
        openNetworks={() => {}}
      />,
    );
    // 網段 lives on its own console page (a tab next to 路由), not on the list.
    expect(overview).not.toContain("先設定可轉送網段");
    expect(overview).not.toContain("內部網段");
    expect(overview).toContain("新增第一個自架服務");
  }
});

test("ingress choices use existing controls and distinguish a WAN draft from a working endpoint", () => {
  const markup = renderToStaticMarkup(
    <IngressFields
      draft={{ ...draft, ingress: "WAN" }}
      set={() => {}}
      wanConfigured={false}
      wanAddress="203.0.113.10"
    />,
  );
  expect(markup).toContain('value="INTERNAL"');
  expect(markup).toContain('value="WAN"');
  expect(markup).not.toContain('value="CLOUDFLARE_TUNNEL"');
  expect(markup).toContain("WAN 入口尚未啟用");
  expect(markup).toContain("自架服務會在啟用後生效");
  expect(markup).toContain("預計使用 203.0.113.10");
  const configured = renderToStaticMarkup(
    <IngressFields
      draft={{ ...draft, ingress: "WAN" }}
      set={() => {}}
      wanConfigured
      wanAddress="203.0.113.10"
    />,
  );
  expect(configured).toContain("不會自動修改 DNS 或防火牆");
});
