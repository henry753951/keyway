import { expect, test } from "bun:test";
import { classifyTraverse } from "../src/lib/navigation/history";
import { parentOf } from "../src/lib/navigation/parent";

const at = (index: number) => ({ key: `k${index}`, index });

test("only the app's own back animates a traverse; the system's traverses show the page still", () => {
  // The nav bar's ‹ (an app back, one entry back): animates back.
  expect(classifyTraverse(at(3), at(2), true, false)).toEqual({ animate: true, direction: -1 });
  // The iOS edge swipe or the browser's back button: the system already animated it.
  expect(classifyTraverse(at(3), at(2), false, false)).toEqual({ animate: false, direction: -1 });
  // A browser that already showed its own transition vetoes ours, even for the app's back.
  expect(classifyTraverse(at(3), at(2), true, true)).toEqual({ animate: false, direction: -1 });
  // Forward never animates as a back.
  expect(classifyTraverse(at(2), at(3), true, false)).toEqual({ animate: false, direction: 1 });
});

test("the parent link is the crumb before the page, never a context's home", () => {
  const trail = [
    { label: "我的工作區", href: "/" },
    { label: "公告", href: "/announcements" },
    { label: "某則公告", href: "/announcements/a/1" },
  ];
  expect(parentOf(trail)?.href).toBe("/announcements");
  expect(parentOf(trail.slice(0, 2))).toBeUndefined();
  expect(
    parentOf([
      { label: "管理主控台", href: "/admin" },
      { label: "成員", href: "/admin/users" },
    ]),
  ).toBeUndefined();
  expect(parentOf(undefined)).toBeUndefined();
});
