import assert from "node:assert/strict";
import test from "node:test";
import {
  isMatchNumber,
  loginHint,
  matchChoices,
  matchDecision,
  matchNumber,
} from "../src/features/cli-access/login-request.ts";
import { cliConfirmPage } from "../src/features/cli-access/pages.ts";
import { cliLoginRequest } from "../src/features/notifications/catalog.ts";

test("match numbers are two digits", () => {
  for (let index = 0; index < 500; index++) assert.ok(isMatchNumber(matchNumber()));
  assert.equal(
    matchNumber(() => 10),
    10,
  );
  assert.equal(isMatchNumber(9), false);
  assert.equal(isMatchNumber(100), false);
  assert.equal(isMatchNumber("42"), false);
});

test("the page offers the right number and two other distinct two-digit numbers", () => {
  for (let index = 0; index < 500; index++) {
    const match = matchNumber();
    const choices = matchChoices(match);
    assert.equal(choices.length, 3);
    assert.equal(new Set(choices).size, 3);
    assert.ok(choices.includes(match));
    assert.ok(choices.every(isMatchNumber));
  }
  // A random source that keeps repeating the right number still ends with three.
  let calls = 0;
  const sticky = (min: number) => (min === 0 ? 0 : ++calls < 5 ? 42 : 40 + calls);
  const choices = matchChoices(42, sticky);
  assert.equal(new Set(choices).size, 3);
  assert.ok(choices.includes(42));
});

test("only the right pick approves; anything else denies", () => {
  assert.equal(matchDecision(42, "42"), "approve");
  assert.equal(matchDecision(42, "24"), "deny");
  assert.equal(matchDecision(42, undefined), "deny");
  assert.equal(matchDecision(42, ["42", "42"]), "deny");
  assert.equal(matchDecision(42, "042"), "deny");
  assert.equal(matchDecision(42, " 42"), "deny");
});

test("login hints are a name or an address, never control text", () => {
  assert.equal(loginHint("alice"), "alice");
  assert.equal(loginHint(" alice@example.test "), "alice@example.test");
  assert.equal(loginHint(""), null);
  assert.equal(loginHint("a b"), null);
  assert.equal(loginHint("a\u0000"), null);
  assert.equal(loginHint("x".repeat(255)), null);
  assert.equal(loginHint(42), null);
});

test("the confirm page shows three picks, each posting its number", () => {
  const html = cliConfirmPage({
    action: "/device",
    approve: { xsrf: "x", user_code: "WDJB-MJHT", confirm: "yes" },
    deny: { xsrf: "x", user_code: "WDJB-MJHT", abort: "yes" },
    deviceName: "lab-pc",
    ipAddress: null,
    requestedAt: null,
    username: "cli-user",
    userCode: "WDJB-MJHT",
    nonce: "bm9uY2U=",
    matchChoices: [17, 42, 88],
  });
  assert.match(html, /選擇終端機顯示的數字/);
  for (const choice of [17, 42, 88])
    assert.match(
      html,
      new RegExp(
        `name="confirm" value="yes"><input type="hidden" name="match" value="${choice}"><button class="pick"`,
      ),
    );
  assert.doesNotMatch(html, /type="submit">核准<\/button>/, "no plain 核准 without a pick");
  assert.match(html, /name="abort" value="yes"><button class="btn ghost" type="submit">拒絕/);
});

test("the CLI sign-in prompt opens /device without either code", () => {
  const data = cliLoginRequest.data.parse({ deviceName: "lab-pc" });
  assert.equal(cliLoginRequest.url({ type: "cli_device_code", id: "test" }, data), "/device");
  const text = cliLoginRequest.render(data, { actorName: null, timeZone: "UTC" });
  assert.equal(text.title, "要讓 Keyway CLI 在「lab-pc」登入？");
  for (const extra of [{ userCode: "WDJB-MJHT" }, { match: 42 }])
    assert.equal(cliLoginRequest.data.safeParse({ ...data, ...extra }).success, false);
});
