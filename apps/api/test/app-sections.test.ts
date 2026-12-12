import assert from "node:assert/strict";
import test from "node:test";
import { appSection } from "../src/features/directory/sections.ts";

test("an app without a category is a member's when a person owns it, administrators included", () => {
  assert.equal(
    appSection({ category: "未分類", owner: { id: "owner" }, ownerRole: null }),
    "member",
  );
  assert.equal(appSection({ category: "" }), "uncategorized");
  assert.equal(appSection({ category: "未分類", ownerRole: { key: "lab-team" } }), "member");
});

test("administrator-managed apps without a category are 未分類", () => {
  assert.equal(appSection({ category: "未分類", ownerRole: { key: "admin" } }), "uncategorized");
  assert.equal(appSection({ category: null, ownerRole: { key: "admin" } }), "uncategorized");
  assert.equal(appSection({ category: "基礎建設", ownerRole: { key: "admin" } }), "category");
});
