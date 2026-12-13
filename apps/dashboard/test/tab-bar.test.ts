import { describe, expect, test } from "bun:test";
import { navTree, type NavNode } from "../src/app/navigation";
import {
  defaultTabs,
  moveItem,
  moreGroups,
  tabBarUpdate,
  tabHolds,
  tabNodes,
  tabPriority,
} from "../src/app/tab-bar";

const member = navTree("workspace", { roles: ["member"] });
const guest = navTree("workspace", { roles: [] });
const admin = navTree("console", { roles: ["member", "admin"] });
const flat = (groups: ReturnType<typeof navTree>) => groups.flatMap((group) => group.items);
const paths = (nodes: NavNode[]) => nodes.map((node) => node.path);

describe("phone tab bar", () => {
  test("the default is the first four pages the person can open", () => {
    expect(paths(defaultTabs("workspace", flat(member)))).toEqual([
      "/account",
      "/",
      "/notifications",
      "/services/apps",
    ]);
    // Without service access, the next page in priority takes the place.
    expect(paths(defaultTabs("workspace", flat(guest)))).toEqual([
      "/account",
      "/",
      "/notifications",
      "/announcements",
    ]);
    expect(paths(defaultTabs("console", flat(admin)))).toEqual([
      "/admin",
      "/admin/users",
      "/admin/apps",
      "/admin/routes",
    ]);
  });

  test("a chosen bar keeps its order; fewer than four fill up from the default order", () => {
    const chosen = ["/announcements", "/account", "/notifications", "/", "/services/apps"];
    expect(paths(tabNodes("workspace", chosen, flat(member)))).toEqual([
      "/announcements",
      "/account",
      "/notifications",
      "/",
    ]);
    expect(paths(tabNodes("workspace", ["/notifications"], flat(member)))).toEqual([
      "/notifications",
      "/account",
      "/",
      "/services/apps",
    ]);
  });

  test("a chosen page the person cannot open is replaced by the next in priority", () => {
    const chosen = ["/services/routes", "/account", "/notifications", "/"];
    expect(paths(tabNodes("workspace", chosen, flat(guest)))).toEqual([
      "/account",
      "/notifications",
      "/",
      "/announcements",
    ]);
  });

  test("saving the default order stores none; a choice stores its four tabs in order", () => {
    const nodes = flat(member);
    expect(tabBarUpdate("workspace", [])).toEqual({
      context: "workspace",
      tabs: [],
    });
    const chosen = tabNodes(
      "workspace",
      ["/notifications", "/account", "/", "/announcements"],
      nodes,
    );
    expect(tabBarUpdate("workspace", paths(chosen))).toEqual({
      context: "workspace",
      tabs: ["/notifications", "/account", "/", "/announcements"],
    });
  });

  test("帳號安全 is part of 個人 and never a tab of its own", () => {
    const account = flat(member).find((node) => node.path === "/account")!;
    expect(tabHolds(account, "/security")).toBe(true);
    expect(tabHolds(account, "/security/passkeys")).toBe(true);
    expect(tabHolds(account, "/notifications")).toBe(false);
    expect(Object.values(tabPriority).flat()).not.toContain("/security");
  });

  test("moveItem moves one entry and keeps the rest in order", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b"], 1, 5)).toEqual(["a", "b"]);
  });
});

test("更多 combines short lists without dropping unpinned pages or repeating tabs", () => {
  for (const [context, groups] of [
    ["workspace", member],
    ["workspace", guest],
    ["console", admin],
  ] as const) {
    const all = flat(groups);
    const tabs = defaultTabs(context, all);
    const more = moreGroups(context, groups, tabs);
    expect(more.length).toBe(context === "console" ? 2 : 1);
    expect(paths(flat(more))).toContain("/status");
    expect(paths(flat(more))).toEqual(paths(all.filter((node) => !tabs.includes(node))));
  }
  const pinned = tabNodes("workspace", ["/status"], flat(member));
  expect(paths(flat(moreGroups("workspace", member, pinned)))).not.toContain("/status");
  const operations = tabNodes(
    "console",
    ["/admin/tokens", "/admin/sign-in", "/admin/sync", "/admin/audit"],
    flat(admin),
  );
  expect(moreGroups("console", admin, operations)).toHaveLength(1);
});
