import { groupBySection } from "../src/lib/application-category";
import { newEntry, neighbours } from "../src/features/catalog/directory-position";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminApp } from "../src/api/contract";
import { CategoryField } from "../src/components/category-field";
import { DirectoryList, entryRow } from "../src/features/catalog/directory-list";
import {
  catalogEntries,
  entryIdOf,
  filterApps,
  kindFilters,
  kindLabel,
  kindOf,
  directoryDefaults,
  mergeCategories,
  ownerFilters,
} from "../src/features/catalog/model";
import { NewItemChooser } from "../src/features/catalog/new-item";
import {
  catalogDepth,
  catalogPath,
  entryView,
  parentCatalogView,
  parseCatalogView,
  tabOfView,
  viewUnderRoute,
} from "../src/features/catalog/views";
import { tabsOf } from "../src/features/catalog/entry-screen";
import { chrome, runFixture, source } from "./browser-fixture";

// The toolbars read their state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";
const routeId = "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11";
const me = "8b1f9d2e-1c3a-4e5f-9a7b-0c1d2e3f4a5b";

function app(overrides: Partial<AdminApp>): AdminApp {
  return {
    id,
    slug: "example",
    name: "Example",
    description: "",
    category: "未分類",
    type: "BOOKMARK",
    url: "https://example.org/",
    managedBy: null,
    enabled: true,
    listed: true,
    requiresNasAccount: false,
    oidcClientId: null,
    roles: ["member"],
    directoryRoles: ["member"],
    sortOrder: 0,
    iconId: null,
    iconPreset: null,
    owner: null,
    mine: false,
    section: overrides.category && overrides.category !== "未分類" ? "category" : "uncategorized",
    maintenance: null,
    links: [],
    ssoApplicationId: null,
    routeApplicationId: null,
    linkable: false,
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

const bookmark = app({ id: "00000000-0000-4000-8000-000000000001", name: "Wiki" });
const oidc = app({
  id: "00000000-0000-4000-8000-000000000002",
  name: "GitLab",
  type: "OIDC",
  category: "研究工具",
  mine: true,
  owner: { kind: "person", id: me, name: "我" },
});
const saml = app({ id: "00000000-0000-4000-8000-000000000003", name: "Moodle", type: "SAML" });
// A route's app is a forward-auth (or, when public, bookmark) entry managed by the route.
const route = app({
  id: "00000000-0000-4000-8000-000000000004",
  name: "Jupyter",
  type: "FORWARD_AUTH",
  managedBy: "app-route",
  url: "https://notebook.apps.example.test/",
  category: "Lab Services",
});
const publicRoute = app({
  id: "00000000-0000-4000-8000-000000000005",
  name: "Status",
  managedBy: "app-route",
});
const nas = app({
  id: "00000000-0000-4000-8000-000000000006",
  name: "NAS",
  type: "OIDC",
  managedBy: "nas",
});
const all = [bookmark, oidc, saml, route, publicRoute, nas];

test("every entry is labelled by what it is, not by its stored app type", () => {
  expect(all.map(kindOf)).toEqual(["bookmark", "sso", "sso", "route", "route", "nas"]);
  expect(all.map(kindLabel)).toEqual([
    "書籤",
    "單一登入 · OIDC",
    "單一登入 · SAML",
    "自架服務",
    "自架服務",
    "NAS",
  ]);
  expect(kindOf(app({ type: "FORWARD_AUTH" }))).toBe("gateway");
});

test("kind filters list only kinds in use; NAS is found under 單一登入", () => {
  expect(kindFilters(all).map((option) => option.label)).toEqual([
    "全部類型",
    "書籤",
    "單一登入",
    "自架服務",
  ]);
  expect(kindFilters([bookmark]).map((option) => option.value)).toEqual(["all", "bookmark"]);
  const names = (query: Partial<typeof directoryDefaults>) =>
    filterApps(all, { ...directoryDefaults, ...query }).map((item) => item.name);
  expect(names({ kind: "sso" })).toEqual(["GitLab", "Moodle", "NAS"]);
  expect(names({ kind: "route" })).toEqual(["Jupyter", "Status"]);
  // Signs in through Keyway: OIDC/SAML apps and the NAS; bookmarks and plain routes do not.
  expect(names({ sso: "yes" })).toEqual(["GitLab", "Moodle", "NAS"]);
  expect(names({ sso: "no" })).toEqual(["Wiki", "Jupyter", "Status"]);
  // Search matches the name, the address or the category, ignoring case.
  expect(names({ q: "NOTEBOOK" })).toEqual(["Jupyter"]);
  expect(names({ q: "git" })).toEqual(["GitLab"]);
  expect(names({ q: "lab services" })).toEqual(["Jupyter"]);
  expect(names({ q: "wiki", kind: "sso" })).toEqual([]);
  expect(names({ owner: "mine" })).toEqual(["GitLab"]);
  expect(names({ owner: "none" })).toEqual(["Wiki", "Moodle", "Jupyter", "Status", "NAS"]);
  expect(names({ sort: "name" })).toEqual(["GitLab", "Jupyter", "Moodle", "NAS", "Status", "Wiki"]);
  expect(ownerFilters(all, me).map((option) => option.label)).toEqual([
    "全部負責人",
    "我的",
    "管理員管理",
  ]);
});

test("one category list: by name, with 未分類 always offered and last", () => {
  const merged = mergeCategories(["基礎建設", "未分類", "服務"], all);
  expect(merged.at(-1)).toBe("未分類");
  expect(new Set(merged)).toEqual(
    new Set(["基礎建設", "服務", "研究工具", "Lab Services", "未分類"]),
  );
  expect(merged.slice(0, -1)).toEqual(
    merged.slice(0, -1).toSorted((a, b) => a.localeCompare(b, "zh-Hant")),
  );
  expect(mergeCategories([], [])).toEqual(["未分類"]);
});

test("a directory row: kind as a quiet column, the address, and its state", () => {
  const row = entryRow(route, {
    href: "/admin/apps/a/x",
    viewerId: me,
    showOwner: true,
  });
  expect(row.columns?.[0]?.label).toBe("自架服務");
  expect(row.address).toBe("notebook.apps.example.test");
  expect(row.status ?? []).toEqual([]);
  const draft = entryRow(app({ enabled: false, listed: false }), {
    href: "/admin/apps/a/x",
    viewerId: me,
    showOwner: true,
  });
  expect(draft.muted).toBe(true);
  expect(draft.status?.map((state) => state.label)).toEqual(["未啟用"]);
  const markup = renderToStaticMarkup(
    <DirectoryList
      apps={all.map((item) => ({
        ...item,
        section: item.category === "Lab Services" ? "uncategorized" : item.section,
        category: item.category.replace("Lab Services", "未分類"),
      }))}
      viewer={{ id: me, isAdmin: true }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
    />,
  );
  for (const label of [
    "書籤",
    "單一登入",
    "OIDC",
    "SAML",
    "自架服務",
    "NAS",
    "搜尋名稱、網址或負責人",
  ])
    expect(markup).toContain(label);
  expect(markup.replaceAll("<wbr/>", "").replaceAll(/<\/?span>/g, "")).toContain(
    "notebook.apps.example.test",
  );
  expect(markup).toContain('aria-label="篩選"');
  // Routes open the same entry page as everything else, below the directory.
  expect(markup).toContain(`href="/admin/apps/a/${route.id}"`);
  expect(markup).not.toContain("/admin/routes");
  const member = renderToStaticMarkup(
    <DirectoryList
      apps={[oidc]}
      viewer={{ id: me, isAdmin: false }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
    />,
  );
  expect(member).toContain('aria-label="篩選"');
  expect(member).toContain('placeholder="搜尋名稱或網址"');
});

test.skipIf(!chrome)(
  "directory sheet and popover show owner filters only in the admin console",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { DirectoryList } from ${source("features/catalog/directory-list.tsx")};

try {
  const apps = ${JSON.stringify([bookmark, oidc])};
  const noop = () => {};
  for (const isAdmin of [true, false]) {
    // Use identical data so only the viewer determines whether owner choices appear.
    const root = createRoot(document.getElementById("root"));
    flushSync(() => root.render(
      <DirectoryList apps={apps} viewer={{ id: ${JSON.stringify(me)}, isAdmin }}
        hrefOf={(id) => "/apps/" + id} open={noop} create={noop} reload={noop} />
    ));
    document.querySelector('button[aria-label="篩選"]').click();
    for (let i = 0; i < 60 && !document.querySelector('[role="dialog"] input[type="radio"]'); i++)
      await new Promise(requestAnimationFrame);
    const choices = [...document.querySelectorAll('[role="dialog"] input[type="radio"]')]
      .map(input => input.labels[0].textContent.trim());
    for (const label of ["全部類型", "用 Keyway 登入", "依類別"])
      if (!choices.includes(label)) throw Error("Missing " + label + " in " + choices);
    for (const label of ["全部負責人", "我的", "管理員管理"])
      if (choices.includes(label) !== isAdmin)
        throw Error("Wrong owner choices for isAdmin=" + isAdmin + ": " + choices);
    root.unmount();
  }
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["375,812", "1180,900"],
    );
    expect(results).toEqual(["PASS", "PASS"]);
  },
  30000,
);

test("both lists share entry pages, each tab a URL; old route links resolve to the entry", () => {
  for (const base of [
    "/admin/apps",
    "/admin/routes",
    "/services/apps",
    "/services/routes",
  ] as const)
    for (const path of [
      base,
      `${base}/a/${id}`,
      `${base}/a/${id}/basics`,
      `${base}/a/${id}/sso`,
      `${base}/a/${id}/sso/edit`,
      `${base}/a/${id}/rules`,
      `${base}/a/${id}/access`,
      `${base}/a/${id}/sync`,
      `${base}/a/${id}/activity`,
      `${base}/a/${id}/settings`,
      `${base}/a/${id}/visibility`,
    ])
      expect(catalogPath(base, parseCatalogView(base, path))).toBe(path);
  for (const path of [
    "/admin/apps/new",
    "/admin/apps/new/bookmark",
    "/admin/apps/new/sso",
    "/admin/apps/new/route",
  ])
    expect(catalogPath("/admin/apps", parseCatalogView("/admin/apps", path))).toBe(path);
  // 應用路由's own 新增 is the same route form.
  expect(parseCatalogView("/admin/routes", "/admin/routes/new")).toEqual({
    name: "new-kind",
    kind: "route",
  });
  // 網段 is the console's only.
  expect(parseCatalogView("/admin/routes", "/admin/routes/networks")).toEqual({ name: "networks" });
  expect(parseCatalogView("/services/routes", "/services/routes/networks")).toEqual({
    name: "list",
  });
  expect(parseCatalogView("/admin/apps", "/admin/apps/networks")).toEqual({ name: "list" });
  // Old route URLs (/admin/routes/r/<id>) are gone: they land on the list.
  expect(parseCatalogView("/admin/routes", `/admin/routes/r/${routeId}`)).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", "/admin/apps/a/not-an-id")).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", `/admin/apps/a/${id}/nope`)).toEqual(entryView(id));
  expect(parseCatalogView("/admin/apps", `/admin/apps/a/${id}/overview`)).toEqual(entryView(id));
});

test("each page knows its depth, its tab and the way back", () => {
  expect(catalogDepth({ name: "list" })).toBe(0);
  expect(catalogDepth({ name: "networks" })).toBe(0);
  expect(catalogDepth(entryView(id, "rules"))).toBe(1);
  expect(catalogDepth({ name: "section", id, section: "icon" })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "section", id, section: "icon" })).toEqual(
    entryView(id, "settings"),
  );
  expect(parentCatalogView("/admin/apps", { name: "section", id, section: "visibility" })).toEqual(
    entryView(id, "access"),
  );
  expect(parentCatalogView("/admin/apps", { name: "new-kind", kind: "sso" })).toEqual({
    name: "new",
  });
  expect(parentCatalogView("/admin/routes", { name: "new-kind", kind: "route" })).toEqual({
    name: "list",
  });
  expect(parentCatalogView("/admin/apps", { name: "list" })).toBeNull();
  // A route's linked sign-in app sits under 存取; an app's own SSO under 登入設定.
  expect(tabOfView(entryView(id, "sso"), true)).toBe("access");
  expect(tabOfView(entryView(id, "sso"), false)).toBe("sso");
  expect(tabOfView({ name: "sso-edit", id }, false)).toBe("sso");
  expect(tabOfView({ name: "section", id, section: "basics" }, false)).toBe("settings");
});

test("an entry's tabs follow its kind and context", () => {
  expect(tabsOf(route, false)).toEqual([
    "overview",
    "rules",
    "access",
    "sync",
    "activity",
    "settings",
  ]);
  expect(tabsOf(oidc, true)).toEqual([
    "overview",
    "sso",
    "routes",
    "access",
    "activity",
    "settings",
  ]);
  // The app audit log is the console's: 我的工作區 has no 活動 for an app.
  expect(tabsOf(oidc, false)).toEqual(["overview", "sso", "routes", "access", "settings"]);
  expect(tabsOf(bookmark, false)).toEqual(["overview", "routes", "access", "settings"]);
  expect(tabsOf(nas, true)).toEqual(["overview", "sso", "access", "activity", "settings"]);
});

test("新增 preserves all three destinations and disabled gateway explanations", () => {
  const markup = (kind: "bookmark" | "sso" | "route", blocked: string | null, pending = false) =>
    renderToStaticMarkup(
      <NewItemChooser
        kind={kind}
        setKind={() => {}}
        onNext={() => {}}
        routePending={pending}
        routeBlocked={blocked}
      />,
    );
  for (const kind of ["bookmark", "sso", "route"] as const) {
    const open = markup(kind, null);
    expect(open).toContain(`data-scene="${kind === "route" ? "route-address" : kind}"`);
    expect(open).toContain('data-tour="app-kind"');
    expect(open).toContain("下一步");
    expect(catalogPath("/admin/apps", { name: "new-kind", kind })).toBe(`/admin/apps/new/${kind}`);
    expect(catalogPath("/services/apps", { name: "new-kind", kind })).toBe(
      `/services/apps/new/${kind}`,
    );
  }
  const reason = "伺服器尚未設定自架服務網域";
  expect(markup("route", reason)).toContain(reason);
  expect(markup("route", reason)).toMatch(/data-tour="app-new-next"[^>]*disabled/);
  expect(markup("route", null, true)).toMatch(/data-tour="app-new-next"[^>]*disabled/);
  expect(markup("sso", reason)).not.toContain(reason);
});

test("the category picker offers the shared list and a new name", () => {
  const known = renderToStaticMarkup(
    <CategoryField
      id="c"
      value="研究工具"
      categories={["研究工具", "未分類"]}
      onChange={() => {}}
    />,
  );
  expect(known).toContain('aria-pressed="true"');
  expect(known).toContain("新類別");
  expect(known).not.toContain('id="c"');
  const custom = renderToStaticMarkup(
    <CategoryField id="c" value="新的" categories={["未分類"]} onChange={() => {}} />,
  );
  expect(custom).toContain('id="c"');
  expect(custom).toContain('value="新的"');
});

// Grafana as production has it: a route (forward-auth entry) and the OIDC app it signs in with.
const grafanaRoute = app({
  id: "00000000-0000-4000-8000-000000000007",
  name: "Grafana",
  type: "FORWARD_AUTH",
  managedBy: "app-route",
  url: "https://grafana.apps.example.test/",
  category: "監控",
  ssoApplicationId: "00000000-0000-4000-8000-000000000008",
});
const grafanaSso = app({
  id: "00000000-0000-4000-8000-000000000008",
  name: "Grafana SSO",
  type: "OIDC",
  category: "監控",
  routeApplicationId: grafanaRoute.id,
});

test("a route and its sign-in app are one row, found under both 自架服務 and 單一登入", () => {
  const apps = [...all, grafanaRoute, grafanaSso];
  const entries = catalogEntries(apps);
  expect(entries.map((item) => item.name)).not.toContain("Grafana SSO");
  expect(entries.filter((item) => item.name === "Grafana")).toHaveLength(1);
  expect(kindLabel(grafanaRoute)).toBe("自架服務 · 單一登入");
  expect(entryRow(grafanaRoute, { href: "#", viewerId: me, showOwner: false }).columns).toEqual([
    { label: "自架服務 · 單一登入" },
  ]);
  const names = (kind: string) =>
    filterApps(entries, { ...directoryDefaults, kind }).map((item) => item.name);
  expect(names("route")).toEqual(["Jupyter", "Status", "Grafana"]);
  expect(names("sso")).toEqual(["GitLab", "Moodle", "NAS", "Grafana"]);
  // The hidden app does not add a filter of its own.
  expect(
    kindFilters(catalogEntries([bookmark, grafanaRoute, grafanaSso])).map((o) => o.value),
  ).toEqual(["all", "bookmark", "sso", "route"]);
  // Someone who sees only the sign-in app (not the route) still gets it as a row.
  expect(catalogEntries([grafanaSso]).map((item) => item.name)).toEqual(["Grafana SSO"]);
  expect(entryIdOf(apps, grafanaSso.id)).toBe(grafanaRoute.id);
  expect(entryIdOf([grafanaSso], grafanaSso.id)).toBe(grafanaSso.id);
});

test("the sign-in app's old pages open under the route's entry", () => {
  const entry = grafanaRoute.id;
  const other = grafanaSso.id;
  for (const path of [`/admin/apps/a/${entry}/sso/access`, `/admin/apps/a/${entry}/sso/new`])
    expect(catalogPath("/admin/apps", parseCatalogView("/admin/apps", path))).toBe(path);
  expect(viewUnderRoute(entryView(other), entry)).toEqual(entryView(entry));
  expect(viewUnderRoute(entryView(other, "sso"), entry)).toEqual(entryView(entry, "sso"));
  expect(viewUnderRoute({ name: "sso-edit", id: other }, entry)).toEqual({
    name: "sso-edit",
    id: entry,
  });
  expect(viewUnderRoute(entryView(other, "access"), entry)).toEqual({
    name: "sso-access",
    id: entry,
  });
  expect(viewUnderRoute({ name: "section", id: other, section: "icon" }, entry)).toEqual(
    entryView(entry),
  );
  expect(catalogDepth({ name: "sso-access", id: entry })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "sso-new", id: entry })).toEqual(
    entryView(entry, "access"),
  );
});

test("a role holder manages the team's apps without claiming administrator-managed ones", () => {
  const shared = app({
    id: "team-app",
    mine: true,
    owner: { kind: "role", key: "team:docs", id: "team", name: "文件協作" },
    section: "member",
  });
  const managed = app({ id: "managed", owner: null, mine: false });
  expect(filterApps([shared, managed], { ...directoryDefaults, owner: "mine" })).toEqual([shared]);
  expect(filterApps([shared, managed], { ...directoryDefaults, owner: "none" })).toEqual([managed]);
  expect(filterApps([shared, managed], { ...directoryDefaults, owner: "team" })).toEqual([shared]);
  expect(filterApps([shared, managed], { ...directoryDefaults, q: "文件協作" })).toEqual([shared]);
  expect(ownerFilters([shared, managed], me)).toContainEqual({ label: "文件協作", value: "team" });
});
test("position anchors stay inside the selected section and exclude the target", () => {
  const early = app({ id: "early", section: "member", sortOrder: 10 });
  const late = app({ id: "late", section: "member", sortOrder: 20 });
  const managed = app({ id: "managed", section: "uncategorized" });
  const items = [late, managed, oidc, early];
  expect(neighbours(items, newEntry("未分類"))).toEqual([early, late]);
  expect(neighbours(items, early)).toEqual([late]);
  expect(neighbours(items, newEntry(" 研究工具 "))).toEqual([oidc]);
  expect(neighbours(items, managed)).toEqual([]);
  expect(groupBySection(items).map((g) => g.title)).toEqual(["研究工具", "成員的應用", "未分類"]);
});

test.skipIf(!chrome)(
  "new app chooser keeps the same diagram through swipes and keyboard selection",
  async () => {
    const sizes = ["375,812", "820,1024", "1180,820", "1440,900"];
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { LazyMotion, domMax } from "motion/react";
import { NewItemChooser } from ${source("features/catalog/new-item.tsx")};
let next = null;
function Host() {
  const [kind, setKind] = useState("route");
  return <LazyMotion features={domMax}><NewItemChooser kind={kind} setKind={setKind} routeBlocked="尚未設定網域" onNext={() => { next = kind; }} /></LazyMotion>
}
createRoot(document.getElementById("root")).render(<Host />);
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const get = selector => document.querySelector(selector);
const check = (result, message) => { if (!result) throw new Error(message); };
(async () => {
  await delay(200);
  const diagram = get("[data-scene]");
  const nextButton = get('[data-tour="app-new-next"]');
  const swipe = async (dx, dy = 0) => {
    const send = (name,x,y) => diagram.dispatchEvent(new PointerEvent(name, {
      pointerType:"touch",pointerId:4,isPrimary:true,bubbles:true,clientX:x,clientY:y,
    }));
    send("pointerdown",100,100);
    send("pointerup",100+dx,100+dy);
    await delay(45);
  };
  check(nextButton.disabled, "blocked service enabled");
  await swipe(65,120);
  check(diagram.dataset.scene === "route-address", "vertical scroll changed selection");
  await swipe(80);
  check(diagram.dataset.scene === "sso", "right swipe did not choose SSO");
  await swipe(80);
  check(diagram.dataset.scene === "bookmark", "interrupted transition dropped");
  await swipe(-80);
  check(diagram.dataset.scene === "sso", "left swipe did not choose SSO");
  const checked = get('[role="radio"][aria-checked="true"]');
  checked.focus();
  checked.dispatchEvent(new KeyboardEvent("keydown", { key:"ArrowLeft", bubbles:true }));
  await delay(60);
  check(diagram === get("[data-scene]") && diagram.dataset.scene === "bookmark","keyboard choice failed");
  check(document.activeElement?.getAttribute("aria-checked") === "true","focus lost");
  nextButton.click();
  check(next === "bookmark","wrong next action");
  document.body.dataset.result = "PASS";
})().catch(error => document.body.dataset.result = error.message);
`,
      sizes,
    );
    expect(results).toEqual(sizes.map(() => "PASS"));
  },
  60000,
);
