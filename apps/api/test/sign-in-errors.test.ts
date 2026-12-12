import assert from "node:assert/strict";
import test from "node:test";
import { errors } from "oidc-provider";
import {
  GENERIC_REASON,
  SamlRequestError,
  oidcFailureReason,
  samlFailureReason,
} from "../src/idp/sign-in-errors.ts";
import { statusPage } from "../src/idp/pages.ts";

/** What oidc-provider hands renderError for one of its own errors. */
const out = (error: {
  error: string;
  error_description?: string | undefined;
  message: string;
}) => ({
  error: error.error,
  error_description: error.error_description ?? error.message,
});

test("an unregistered redirect_uri names the address's host and where an admin adds it", () => {
  const reason = oidcFailureReason(
    out(new errors.InvalidRedirectUri()),
    { redirect_uri: "https://direct.example.test/" },
    undefined,
  );
  assert.equal(
    reason,
    "登入位址 <code>direct.example.test</code> 沒有登記在這個應用。管理員可以在應用的「單一登入」設定加入。",
  );
});

test("a requested address is never echoed as markup, and only ever as a host", () => {
  for (const redirect of [
    "https://evil.example/<script>alert(1)</script>",
    'https://x.test/"><img src=x onerror=alert(1)>',
    "javascript:alert(1)",
    "https://user:pass@evil.example/",
    "not a url <b>bold</b>",
    `https://${"a".repeat(3000)}.example/`,
  ]) {
    const reason = oidcFailureReason(
      out(new errors.InvalidRedirectUri()),
      { redirect_uri: redirect },
      undefined,
    );
    assert.doesNotMatch(reason, /<(?!\/?code>)/, redirect);
    assert.doesNotMatch(reason, /script|onerror|javascript|pass|bold/, redirect);
  }
  // Without a usable host the line still says what happened.
  assert.equal(
    oidcFailureReason(out(new errors.InvalidRedirectUri()), {}, undefined),
    "這個登入位址沒有登記在這個應用。管理員可以在應用的「單一登入」設定加入。",
  );
});

test("an unknown, disabled or revoked client each says so", () => {
  const invalid = out(new errors.InvalidClient("client is invalid", "client not found"));
  assert.equal(oidcFailureReason(invalid, {}, null), "這個應用沒有在單一入口登記，請聯絡管理員。");
  assert.equal(
    oidcFailureReason(invalid, {}, { enabled: false, revoked: false }),
    "這個應用目前已停用，請聯絡管理員。",
  );
  assert.equal(
    oidcFailureReason(invalid, {}, { enabled: true, revoked: true }),
    "這個應用的單一登入憑證已撤銷，請聯絡管理員。",
  );
});

test("an expired interaction and a missing PKCE are named", () => {
  for (const expired of [
    new errors.SessionNotFound("authorization request has expired"),
    new errors.SessionNotFound("interaction session not found"),
    new errors.SessionNotFound("interaction session id cookie not found"),
  ])
    assert.equal(
      oidcFailureReason(out(expired), {}, undefined),
      "這次登入已過期，請返回原應用重新開始。",
    );
  assert.equal(
    oidcFailureReason(
      out(
        new errors.InvalidRequest(
          "Authorization Server policy requires PKCE to be used for this request",
        ),
      ),
      {},
      undefined,
    ),
    "這個應用的登入要求缺少 PKCE。管理員可以在應用端開啟 PKCE。",
  );
  assert.equal(
    oidcFailureReason(
      out(new errors.InvalidScope("requested scope is not allowed", "x")),
      {},
      null,
    ),
    GENERIC_REASON,
  );
});

test("the reason reaches the page with the way back into the app unchanged", () => {
  const html = statusPage(
    "登入無法完成",
    oidcFailureReason(
      out(new errors.InvalidRedirectUri()),
      { redirect_uri: "https://direct.example.test/" },
      undefined,
    ),
    "https://keyway.example.test",
    { name: "Example app", url: "https://app.example.test/" },
  );
  assert.match(html, /<code>direct\.example\.test<\/code>/);
  assert.match(html, /<a class="primary" href="https:\/\/app.example.test\/">回到 Example app/);
  assert.match(html, /<a class="secondary" href="https:\/\/keyway.example.test\/">回到 Keyway/);
});

test("SAML: a known refusal says why; anything else stays generic", () => {
  assert.equal(
    samlFailureReason(new SamlRequestError("expired", "Expired SAML request")),
    "這次登入要求已過期，請返回原應用重新開始。",
  );
  assert.match(samlFailureReason(new SamlRequestError("acs", "x")), /回傳位址沒有登記/);
  assert.match(samlFailureReason(new SamlRequestError("issuer", "x")), /Entity ID/);
  assert.match(samlFailureReason(new SamlRequestError("destination", "x")), /SSO 網址/);
  assert.match(samlFailureReason(new Error("ERR_FAILED_TO_VERIFY_SIGNATURE")), /簽章無法驗證/);
  assert.equal(samlFailureReason(new SamlRequestError("malformed", "x")), GENERIC_REASON);
  assert.equal(samlFailureReason(new Error("Invalid request size")), GENERIC_REASON);
  assert.equal(samlFailureReason("<b>not an error</b>"), GENERIC_REASON);
});
