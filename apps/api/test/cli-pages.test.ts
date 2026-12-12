import assert from "node:assert/strict";
import test from "node:test";
import {
  claimCliRequest,
  cliRequestKey,
  openCliRequest,
} from "../src/features/cli-access/interaction.ts";
import {
  cliConfirmPage,
  cliPageCsp,
  deviceResultPage,
  handOverPage,
  usedLinkPage,
} from "../src/features/cli-access/pages.ts";

const portalOrigin = "https://keyway.example.test";
const nonce = "bm9uY2U=";
/** Every script carries the page's nonce; nothing is loaded from elsewhere. */
function assertSelfContained(html: string) {
  assert.doesNotMatch(html, /<script(?! nonce="bm9uY2U=")/);
  assert.doesNotMatch(html, /\b(src|href)="(?!https:\/\/keyway\.example\.test\/|http:\/\/127)/);
}

test("the CSP admits only the page's own script and same-origin forms", () => {
  assert.equal(
    cliPageCsp(nonce),
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-bm9uY2U='; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
});

test("device result pages: a tab may be closed, the installed app goes back into Keyway", () => {
  const fromDevices = deviceResultPage({
    kind: "success",
    portalOrigin,
    returnTo: "devices",
    nonce,
    deviceName: "<b>box</b>",
  });
  assertSelfContained(fromDevices);
  assert.match(fromDevices, /<mark>已核准<\/mark>/);
  assert.match(
    fromDevices,
    /<span class="device">&lt;b&gt;box&lt;\/b&gt;<\/span> 已登入 Keyway CLI。/,
  );
  // Browser tab: the close line (shown by the script) and a quiet link.
  assert.match(fromDevices, /<span data-show="tab" hidden>可以關閉這個分頁，回到終端機。/);
  assert.match(
    fromDevices,
    /<a class="link" data-show="noapp" href="https:\/\/keyway\.example\.test\/security\/sessions">回到單一入口<\/a>/,
  );
  // Installed app: a primary 回到單一入口 instead, never "close this page".
  assert.match(
    fromDevices,
    /<div class="actions" data-show="app" hidden><a class="btn" href="https:\/\/keyway\.example\.test\/security\/sessions">回到單一入口<\/a><\/div>/,
  );
  // Without the script: no close line (it is hidden), the link stays.
  assert.doesNotMatch(fromDevices, /<span data-show="tab">/);

  const elsewhere = deviceResultPage({ kind: "used", portalOrigin, returnTo: "apps", nonce });
  assert.match(elsewhere, /這個代碼已用過/);
  assert.match(elsewhere, /keyway auth login --device/);
  assert.match(elsewhere, /href="https:\/\/keyway\.example\.test\/"/);
  assert.doesNotMatch(elsewhere, /cli\/devices/);
  for (const [kind, title] of [
    ["denied", "已拒絕"],
    ["expired", "代碼已過期"],
    ["failed", "無法完成連線"],
    ["limited", "嘗試次數過多"],
  ] as const)
    assert.match(
      deviceResultPage({ kind, portalOrigin, returnTo: "apps", nonce }),
      new RegExp(`<h1>${title}</h1>`),
    );
});

test("the hand-over page continues to the CLI, or opens it in a tab from the installed app", () => {
  const callback = 'http://127.0.0.1:51234/callback?code=a&state=b"<';
  const approved = handOverPage({
    kind: "approved",
    callback,
    portalOrigin,
    nonce,
    deviceName: "laptop",
  });
  assertSelfContained(approved);
  assert.match(approved, /<mark>已核准<\/mark>/);
  assert.match(approved, /<span class="device">laptop<\/span>/);
  assert.ok(
    approved.includes(
      'data-continue href="http://127.0.0.1:51234/callback?code=a&amp;state=b&quot;&lt;">回到終端機</a>',
    ),
    "the callback is escaped",
  );
  // The script follows the link after a beat in a tab and opens it in a new tab in the app.
  assert.match(approved, /setTimeout\(\(\)=>location\.replace\(go\.href\),600\)/);
  assert.match(approved, /go\.target="_blank"/);
  assert.match(approved, /display-mode: standalone/);
  assert.match(approved, /navigator\.standalone===true/);
  assert.match(
    approved,
    /<span data-show="noapp">終端機已關閉的話，可以直接關閉這個頁面。<br><a class="link" href="https:\/\/keyway\.example\.test\/">回到單一入口<\/a><\/span>/,
  );
  assert.match(
    approved,
    /<span data-show="app" hidden>終端機已關閉的話，回到單一入口即可。<\/span>/,
  );
  assert.match(approved, /<a class="btn ghost" data-show="app" hidden href="[^"]+\/">/);
  const denied = handOverPage({ kind: "denied", callback, portalOrigin, nonce });
  assert.match(denied, /<h1>已拒絕<\/h1>/);
  assert.match(denied, /data-continue/, "a denial still reaches the CLI");
});

test("a used link and the confirmation page", () => {
  const used = usedLinkPage({ portalOrigin, nonce });
  assertSelfContained(used);
  assert.match(used, /<h1>這個登入連結已用過<\/h1>/);
  assert.match(used, /請在終端機重新執行 <code>keyway auth login<\/code>。/);
  assert.match(
    used,
    /data-show="app" hidden><a class="btn" href="https:\/\/keyway\.example\.test\/">/,
  );
  const confirm = cliConfirmPage({
    action: "/device",
    approve: { confirm: "yes" },
    deny: { abort: "yes" },
    deviceName: "<x>",
    ipAddress: null,
    requestedAt: null,
    username: "cli-user",
    userCode: "WDJB-MJHT",
    nonce,
  });
  assertSelfContained(confirm);
  assert.match(confirm, /<p class="code" aria-label="代碼">WDJB-MJHT<\/p>/);
  assert.match(confirm, /確認和終端機顯示的代碼相同。/);
  assert.match(confirm, /<dd>&lt;x&gt;<\/dd>/);
});

test("a loopback request is decided once", async () => {
  const rows = new Map<string, { payload: Record<string, unknown>; consumed: boolean }>();
  const marks = {
    async find(id: string) {
      const row = rows.get(id);
      return row ? { ...row.payload, ...(row.consumed ? { consumed: 1 } : {}) } : undefined;
    },
    async upsert(id: string, payload: Record<string, unknown>) {
      rows.set(id, { payload, consumed: false });
    },
    async consume(id: string) {
      const row = rows.get(id);
      if (!row || row.consumed) throw new Error("consumed");
      row.consumed = true;
    },
  };
  const params = { client_id: "keyway-cli", code_challenge: "abc", state: "s1" };
  const key = cliRequestKey(params);
  assert.match(key, /^cli-request:[0-9a-f]{64}$/);
  assert.notEqual(key, cliRequestKey({ ...params, state: "s2" }));
  assert.equal(await openCliRequest(marks, key, 600), true);
  assert.equal(await openCliRequest(marks, key, 600), true, "viewing again before deciding");
  assert.equal(await claimCliRequest(marks, key, 600), true);
  assert.equal(await claimCliRequest(marks, key, 600), false);
  assert.equal(await openCliRequest(marks, key, 600), false);
  // A decision posted without an earlier view still counts once.
  const fresh = cliRequestKey({ ...params, state: "s3" });
  assert.equal(await claimCliRequest(marks, fresh, 600), true);
  assert.equal(await claimCliRequest(marks, fresh, 600), false);
});
