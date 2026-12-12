import assert from "node:assert/strict";
import test from "node:test";
import { returnApp, statusPage } from "../src/idp/pages.ts";

const portal = "https://keyway.example.com";

test("a failed sign-in leads back into the app it was for, with Keyway second", () => {
  const html = statusPage(
    "無法完成登入",
    "請返回原應用重新開始。",
    portal,
    returnApp({ name: "Wiki <網站>", url: "https://example.com/workspace" }),
  );
  assert.match(
    html,
    /<a class="primary" href="https:\/\/example.com\/workspace">回到 Wiki &lt;網站&gt;/,
  );
  assert.match(html, /<a class="secondary" href="https:\/\/keyway.example.com\/">回到 Keyway<\/a>/);
  assert.doesNotMatch(html, /關閉/);
});

test("without a known app Keyway is the way back", () => {
  const html = statusPage("登入連結已失效", "請重新登入。", portal);
  assert.match(html, /<a class="primary" href="https:\/\/keyway.example.com\/">回到 Keyway/);
  assert.doesNotMatch(html, /class="secondary"/);
});

test("only http(s) app addresses become links", () => {
  assert.equal(returnApp({ name: "x", url: "javascript:alert(1)" }), undefined);
  assert.equal(returnApp({ name: "x", url: "not a url" }), undefined);
  assert.equal(returnApp(null), undefined);
  assert.deepEqual(returnApp({ name: "NAS", url: "https://nas.example.com" }), {
    name: "NAS",
    url: "https://nas.example.com/",
  });
});
