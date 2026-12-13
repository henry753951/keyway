import { describe, expect, test } from "bun:test";
import {
  activeChild,
  contextOf,
  navTree,
  pagesOf,
  productOf,
  switchTarget,
  trailFor,
} from "../src/app/navigation";
import { searchPalette, type PaletteItem } from "../src/app/palette";
import { defaultTabs } from "../src/app/tab-bar";
import {
  canOpenRoute,
  canUseServices,
  isConsoleRoute,
  redirectFor,
  routeOf,
  type RoutePath,
} from "../src/app/routes";
import { readListQuery, writeListQuery } from "../src/hooks/use-list-query";

const member = ["member"];
const admin = ["member", "admin"];
const all = (context: "workspace" | "console", roles: string[]) =>
  navTree(context, { roles }).flatMap((group) => group.items.map((item) => item.path));

describe("permission gating", () => {
  test("members never open console pages; admins open everything", () => {
    const console: RoutePath[] = [
      "/admin",
      "/admin/users",
      "/admin/apps",
      "/admin/routes",
      "/admin/tokens",
      "/admin/sync",
      "/admin/audit",
    ];
    for (const route of console) {
      expect(isConsoleRoute(route)).toBe(true);
      expect(canOpenRoute(route, member)).toBe(false);
      expect(canOpenRoute(route, ["viewer"])).toBe(false);
      expect(canOpenRoute(route, admin)).toBe(true);
    }
  });

  test("服務 needs the member role; personal pages do not", () => {
    expect(canUseServices(member)).toBe(true);
    expect(canUseServices(["viewer"])).toBe(false);
    for (const route of ["/services/apps", "/services/routes", "/docs/gateway"] as const) {
      expect(canOpenRoute(route, member)).toBe(true);
      expect(canOpenRoute(route, ["viewer"])).toBe(false);
    }
    for (const route of ["/", "/account", "/security"] as const)
      expect(canOpenRoute(route, [])).toBe(true);
  });

  test("a member's sidebar has no console entries and no switcher context", () => {
    expect(all("workspace", member).some(isConsoleRoute)).toBe(false);
    expect(all("console", member).some(isConsoleRoute)).toBe(false);
    expect(all("console", admin)).toContain("/admin/users");
  });
});

describe("routes and redirects", () => {
  test("sub-pages belong to their section; unknown paths open the overview", () => {
    expect(routeOf("/services/routes/a/x")).toBe("/services/routes");
    expect(routeOf("/admin/users/u/123")).toBe("/admin/users");
    expect(routeOf("/connect")).toBe("/");
    expect(routeOf("/mailbox")).toBe("/");
    expect(routeOf("/admin")).toBe("/admin");
    expect(routeOf("/nowhere")).toBe("/");
  });

  test("members' 應用目錄 / 應用路由 console paths move to 服務, sub-path kept", () => {
    expect(redirectFor("/admin/apps", member)).toBe("/services/apps");
    expect(redirectFor("/admin/apps/a/123/sso", member)).toBe("/services/apps/a/123/sso");
    expect(redirectFor("/admin/routes/new", member)).toBe("/services/routes/new");
    expect(redirectFor("/admin/routes", admin)).toBeNull();
    expect(redirectFor("/admin/users", member)).toBeNull();
  });

  test("the launcher is the home page; /apps is its old address", () => {
    expect(redirectFor("/apps", member)).toBe("/");
    expect(redirectFor("/apps", admin)).toBe("/");
    expect(routeOf("/")).toBe("/");
    expect(all("workspace", member)[0]).toBe("/");
    expect(all("console", admin)).toContain("/");
  });

  test("phone tab bar: 個人 · 應用 · 通知 · 我的應用; every default tab is in the sidebar", () => {
    const bar = (context: "workspace" | "console", roles: string[]) =>
      defaultTabs(
        context,
        navTree(context, { roles }).flatMap((group) => group.items),
      ).map((node) => node.path);
    expect(bar("workspace", member)).toEqual(["/account", "/", "/notifications", "/services/apps"]);
    expect(bar("console", admin)).toEqual([
      "/admin",
      "/admin/users",
      "/admin/apps",
      "/admin/routes",
    ]);
  });
});

describe("contexts", () => {
  test("console pages are the console; shared pages stay in the remembered one", () => {
    expect(contextOf("/admin/routes", "workspace")).toBe("console");
    expect(contextOf("/notifications", "console")).toBe("workspace");
    expect(contextOf("/services/routes", "console")).toBe("workspace");
    expect(contextOf("/docs/gateway", "console")).toBe("console");
    // The launcher at / is shared: an admin keeps the console's sidebar on it.
    expect(contextOf("/", "console")).toBe("console");
    expect(contextOf("/", "workspace")).toBe("workspace");
  });

  test("switching keeps the equivalent page, else lands on the overview", () => {
    expect(switchTarget("/services/routes", "console")).toBe("/admin/routes");
    expect(switchTarget("/admin/apps/a/1", "workspace")).toBe("/services/apps");
    expect(switchTarget("/account/nas", "console")).toBe("/admin/nas");
    expect(switchTarget("/docs/gateway", "console")).toBe("/docs/gateway");
    expect(switchTarget("/notifications", "console")).toBe("/admin");
    expect(switchTarget("/admin/users", "workspace")).toBe("/");
    expect(switchTarget("/", "console")).toBe("/admin");
  });
});

describe("hierarchy", () => {
  test("breadcrumbs: context › product › child", () => {
    expect(trailFor("/", "workspace").map((crumb) => crumb.label)).toEqual(["我的工作區"]);
    expect(trailFor("/security/passkeys", "workspace").map((crumb) => crumb.label)).toEqual([
      "我的工作區",
      "帳號安全",
      "Passkey",
    ]);
    expect(trailFor("/admin/audit", "console").map((crumb) => crumb.href)).toEqual([
      "/admin",
      "/admin/audit",
    ]);
  });

  test("帳號安全's pages are children of one product", () => {
    const security = productOf("workspace", "/security/passkeys")!;
    expect(security.path).toBe("/security");
    expect(activeChild(security, "/security/passkeys")?.label).toBe("Passkey");
    expect(activeChild(security, "/security/tokens/abc")?.label).toBe("權杖");
  });
});

describe("command palette", () => {
  const pages: PaletteItem[] = pagesOf(navTree("workspace", { roles: admin })).map((page) => ({
    id: page.href,
    group: "頁面",
    label: page.label,
    hint: page.parent,
    href: page.href,
  }));
  const items: PaletteItem[] = [
    ...pages,
    { id: "a", group: "動作", label: "新增路由", href: "/services/routes/new", keywords: "proxy" },
    { id: "r1", group: "自架服務", label: "gpu1", hint: "已停用", href: "/services/routes/a/1" },
    {
      id: "r2",
      group: "自架服務",
      label: "lin-mbp",
      href: "/services/routes/a/2",
      keywords: "macbook",
    },
    { id: "x", group: "應用", label: "Jupyter", href: "https://x", external: true },
  ];

  test("no query: actions and pages only", () => {
    const groups = new Set(searchPalette(items, "").map((item) => item.group));
    expect(groups).toEqual(new Set(["動作", "頁面"]));
  });

  test("ranks whole and prefix matches first, and searches keywords", () => {
    expect(searchPalette(items, "gpu")[0]?.label).toBe("gpu1");
    expect(searchPalette(items, "macbook").map((item) => item.label)).toEqual(["lin-mbp"]);
    expect(searchPalette(items, "passkey")[0]?.href).toBe("/security/passkeys");
    expect(searchPalette(items, "zzz")).toEqual([]);
  });

  test("every word must match", () => {
    expect(searchPalette(items, "gpu 已停用").map((item) => item.label)).toEqual(["gpu1"]);
    expect(searchPalette(items, "gpu 離線")).toEqual([]);
  });
});

describe("list query in the URL", () => {
  const defaults = { q: "", state: "all", sort: "name" };
  test("reads known keys and drops defaults when writing", () => {
    expect(readListQuery("?q=gpu&state=online&other=1", defaults)).toEqual({
      q: "gpu",
      state: "online",
      sort: "name",
    });
    expect(writeListQuery("?other=1", { q: "gpu", state: "all", sort: "seen" }, defaults)).toBe(
      "?other=1&q=gpu&sort=seen",
    );
    expect(writeListQuery("?q=gpu", { q: "", state: "all", sort: "name" }, defaults)).toBe("");
  });
});

test("服務狀態 keeps the active context, label and sidebar", () => {
  for (const context of ["console", "workspace"] as const) {
    expect(contextOf("/status", context)).toBe(context);
    expect(productOf(context, "/status")?.label).toBe("服務狀態");
    expect(switchTarget("/status", context)).toBe("/status");
    expect(trailFor("/status", context).map((crumb) => crumb.href)).toEqual([
      context === "console" ? "/admin" : "/",
      "/status",
    ]);
  }
});
