import assert from "node:assert/strict";
import test from "node:test";
import { tabBarOf, tabBarSchema, tabBarUpdateSchema } from "../src/features/tab-bar/tabs.ts";

test("tab bar: four different allowed tabs per context, or none for the default", () => {
  const ok = (body: unknown) => tabBarUpdateSchema.safeParse(body).success;
  assert.equal(
    ok({ context: "workspace", tabs: ["/account", "/", "/notifications", "/announcements"] }),
    true,
  );
  assert.equal(ok({ context: "workspace", tabs: [] }), true);
  assert.equal(
    ok({ context: "console", tabs: ["/admin", "/", "/admin/sync", "/admin/audit"] }),
    true,
  );
  // Not three, not five, no repeats.
  assert.equal(ok({ context: "workspace", tabs: ["/account", "/", "/notifications"] }), false);
  assert.equal(
    ok({
      context: "workspace",
      tabs: ["/account", "/", "/notifications", "/announcements", "/services/routes"],
    }),
    false,
  );
  assert.equal(
    ok({ context: "workspace", tabs: ["/", "/", "/notifications", "/announcements"] }),
    false,
  );
  // 帳號安全 belongs to 個人; console pages are not workspace tabs; nothing else may pass.
  assert.equal(
    ok({ context: "workspace", tabs: ["/security", "/", "/notifications", "/announcements"] }),
    false,
  );
  assert.equal(
    ok({ context: "workspace", tabs: ["/admin", "/", "/notifications", "/announcements"] }),
    false,
  );
  assert.equal(
    ok({ context: "workspace", tabs: ["javascript:x", "/", "/notifications", "/announcements"] }),
    false,
  );
  assert.equal(
    ok({ context: "console", tabs: ["/account", "/admin", "/admin/users", "/admin/apps"] }),
    false,
  );
  assert.equal(ok({ context: "other", tabs: [] }), false);
  assert.equal(ok({ context: "workspace", tabs: [], extra: true }), false);
});

test("tab bar: a stored choice that is no longer valid reads as the default", () => {
  assert.deepEqual(
    tabBarOf({
      workspaceTabs: ["/notifications", "/", "/announcements", "/account"],
      consoleTabs: ["/admin", "/gone", "/admin/sync", "/admin/audit"],
    }),
    { workspace: ["/notifications", "/", "/announcements", "/account"], console: [] },
  );
  assert.equal(
    tabBarSchema.safeParse(tabBarOf({ workspaceTabs: [], consoleTabs: [] })).success,
    true,
  );
});
